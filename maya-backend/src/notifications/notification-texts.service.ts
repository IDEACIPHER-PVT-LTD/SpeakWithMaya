import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NOTIFICATION_ADMIN_STORE, type NotificationAdminStore } from './notification-admin-store.js';
import { countedWordProblems, textCatalogue, unknownPlaceholders, type Text, type TextInfo, type TextOverride } from './notification-texts.js';

export const TEXT_TITLE_MAX = 80;
export const TEXT_BODY_MAX = 240;
/** Saved texts are read again at most this often (and at once after an admin saves). */
const CACHE_MS = 60_000;

export interface TextEdit {
  enabled: boolean;
  si: Text | null;
  en: Text | null;
}

/** The admin's versions of the automatic messages (Admin › Notifications). */
@Injectable()
export class NotificationTextsService {
  private readonly logger = new Logger(NotificationTextsService.name);
  private cache: { at: number; map: Map<string, TextOverride> } | null = null;

  constructor(@Inject(NOTIFICATION_ADMIN_STORE) private readonly store: NotificationAdminStore) {}

  /** The saved version of a message, or null. A read failure falls back to the code text, never stops a send. */
  async get(key: string): Promise<TextOverride | null> {
    try {
      if (!this.cache || Date.now() - this.cache.at > CACHE_MS) {
        const rows = await this.store.listTextOverrides();
        this.cache = { at: Date.now(), map: new Map(rows.map((r) => [r.key, r])) };
      }
      return this.cache.map.get(key) ?? null;
    } catch (e) {
      this.logger.warn(`Could not read notification texts: ${(e as Error).message}. Using the code text.`);
      return null;
    }
  }

  async list(): Promise<(TextInfo & { override: TextOverride | null })[]> {
    const saved = new Map((await this.store.listTextOverrides()).map((r) => [r.key, r]));
    return textCatalogue(new Date()).map((t) => ({ ...t, override: saved.get(t.key) ?? null }));
  }

  async save(key: string, edit: TextEdit, by: string): Promise<TextOverride | null> {
    const info = textCatalogue(new Date()).find((t) => t.key === key);
    if (!info) throw new NotFoundException('No such message');
    if (!edit.enabled && !info.canTurnOff) throw new BadRequestException('Billing and account messages can\'t be turned off.');
    if (edit.en && !info.langs.includes('en')) throw new BadRequestException('This message has no English version.');
    const si = edit.si && clean(edit.si, info.placeholders, 'Sinhala');
    const en = edit.en && clean(edit.en, info.placeholders, 'English');
    this.cache = null;
    if (edit.enabled && !si && !en) {
      await this.store.deleteTextOverride(key);
      return null;
    }
    const row: TextOverride = { key, enabled: edit.enabled, si: si ?? null, en: en ?? null, updatedAt: null };
    await this.store.saveTextOverride(row, by, new Date());
    return row;
  }

  async reset(key: string): Promise<void> {
    if (!textCatalogue(new Date()).some((t) => t.key === key)) throw new NotFoundException('No such message');
    this.cache = null;
    await this.store.deleteTextOverride(key);
  }
}

function clean(t: Text, allowed: string[], lang: string): Text {
  const title = t.title.trim();
  const body = t.body.trim();
  if (!title || !body) throw new BadRequestException(`Write a ${lang} title and message.`);
  if (title.length > TEXT_TITLE_MAX) throw new BadRequestException(`The ${lang} title is longer than ${TEXT_TITLE_MAX} characters.`);
  if (body.length > TEXT_BODY_MAX) throw new BadRequestException(`The ${lang} message is longer than ${TEXT_BODY_MAX} characters.`);
  const bad = unknownPlaceholders(`${title} ${body}`, allowed);
  if (bad.length) {
    const can = allowed.length ? `It can use ${allowed.map((p) => `{${p}}`).join(', ')}.` : 'It has no numbers to fill in.';
    throw new BadRequestException(`${bad.map((p) => `{${p}}`).join(', ')} can't be filled in for this message. ${can}`);
  }
  if (lang === 'English') {
    const [first] = countedWordProblems(`${title} ${body}`);
    if (first) throw new BadRequestException(`Write ${first.use} instead of "${first.wrote}", so one reads "1 day" and more read "3 days".`);
  }
  return { title, body };
}
