import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_HINT_PACKAGES,
  DEFAULT_PREMIUM_CONFIG,
  HintPackage,
  PremiumConfig,
  validateHintPackage,
  validatePremiumConfig,
} from './plan-rules.js';

const CACHE_MS = 60_000;

/**
 * The one place prices, hint counts and hint packs are read from.
 * Reads the admin-editable tables plan_config and hint_packages (migration 032), caches them
 * for 60 s, and falls back to the built-in defaults when the tables are missing.
 */
@Injectable()
export class PlanCatalogService {
  private readonly logger = new Logger(PlanCatalogService.name);
  private readonly supabase: SupabaseClient;
  private premiumCache: { value: PremiumConfig; at: number } | null = null;
  private packsCache: { value: HintPackage[]; at: number } | null = null;
  private announcementCutoff: Date | null = null;

  constructor(@Optional() config?: ConfigService, @Optional() supabase?: SupabaseClient) {
    if (supabase) {
      this.supabase = supabase;
      return;
    }
    const url =
      config?.get<string>('SUPABASE_URL') || process.env.SUPABASE_URL || 'https://placeholder.supabase.co';
    const key =
      config?.get<string>('SUPABASE_SECRET_KEY') ||
      config?.get<string>('SUPABASE_SERVICE_ROLE_KEY') ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      'placeholder-key';
    this.supabase = createClient(url, key);
  }

  /** Drops the cache (after an admin change). */
  invalidate(): void {
    this.premiumCache = null;
    this.packsCache = null;
  }

  async getPremiumConfig(): Promise<PremiumConfig> {
    if (this.premiumCache && Date.now() - this.premiumCache.at < CACHE_MS) return this.premiumCache.value;
    let value = { ...DEFAULT_PREMIUM_CONFIG };
    try {
      const { data, error } = await this.supabase
        .from('plan_config')
        .select('*')
        .eq('id', 'premium')
        .maybeSingle();
      if (error) throw error;
      if (data) {
        value = {
          name: data.name || DEFAULT_PREMIUM_CONFIG.name,
          priceLkr: Number(data.price_lkr),
          introPriceLkr: Number(data.intro_price_lkr),
          introMonths: Number(data.intro_months),
          hintsPerPeriod: Number(data.hints_per_period),
        };
        this.announcementCutoff = data.announcement_cutoff ? new Date(data.announcement_cutoff) : null;
      }
    } catch (err: any) {
      this.logger.warn(`[PlanCatalog] plan_config unreadable, using defaults: ${err?.message || err}`);
      // Do not cache a fallback for long: retry soon.
      this.premiumCache = { value, at: Date.now() - CACHE_MS + 5_000 };
      return value;
    }
    this.premiumCache = { value, at: Date.now() };
    return value;
  }

  /** Accounts created before this get the one-time "Meet Premium" announcement (null = none). */
  async getAnnouncementCutoff(): Promise<Date | null> {
    await this.getPremiumConfig();
    return this.announcementCutoff;
  }

  /** All hint packs (active and inactive), sorted for display. */
  async getAllHintPackages(): Promise<HintPackage[]> {
    if (this.packsCache && Date.now() - this.packsCache.at < CACHE_MS) return this.packsCache.value;
    let value = DEFAULT_HINT_PACKAGES.map((p) => ({ ...p }));
    try {
      const { data, error } = await this.supabase
        .from('hint_packages')
        .select('id, name, hints, price_lkr, active, sort_order')
        .order('sort_order', { ascending: true });
      if (error) throw error;
      if (Array.isArray(data)) {
        value = data.map((r: any) => ({
          id: r.id,
          name: r.name,
          hints: Number(r.hints),
          priceLkr: Number(r.price_lkr),
          active: Boolean(r.active),
          sortOrder: Number(r.sort_order) || 0,
        }));
      }
    } catch (err: any) {
      this.logger.warn(`[PlanCatalog] hint_packages unreadable, using defaults: ${err?.message || err}`);
      this.packsCache = { value, at: Date.now() - CACHE_MS + 5_000 };
      return value;
    }
    this.packsCache = { value, at: Date.now() };
    return value;
  }

  async getActiveHintPackages(): Promise<HintPackage[]> {
    return (await this.getAllHintPackages()).filter((p) => p.active);
  }

  /** An active hint pack by id, or null. */
  async findActiveHintPackage(id: string): Promise<HintPackage | null> {
    return (await this.getActiveHintPackages()).find((p) => p.id === id) || null;
  }

  // ── Admin ──────────────────────────────────────────────────────────────────────────────

  async updatePremiumConfig(patch: Partial<PremiumConfig>, changedBy: string): Promise<PremiumConfig> {
    const before = await this.getPremiumConfig();
    const next: PremiumConfig = {
      name: patch.name ?? before.name,
      priceLkr: patch.priceLkr ?? before.priceLkr,
      introPriceLkr: patch.introPriceLkr ?? before.introPriceLkr,
      introMonths: patch.introMonths ?? before.introMonths,
      hintsPerPeriod: patch.hintsPerPeriod ?? before.hintsPerPeriod,
    };
    const err = validatePremiumConfig(next);
    if (err) throw new BadRequestException(err);

    const { error } = await this.supabase.from('plan_config').upsert({
      id: 'premium',
      name: next.name.trim(),
      price_lkr: next.priceLkr,
      intro_price_lkr: next.introPriceLkr,
      intro_months: next.introMonths,
      hints_per_period: next.hintsPerPeriod,
      updated_at: new Date().toISOString(),
      updated_by: changedBy,
    });
    if (error) throw new BadRequestException(`Could not save plan settings: ${error.message}`);
    await this.audit('plan_config', 'premium', 'update', before, next, changedBy);
    this.invalidate();
    return next;
  }

  async createHintPackage(pack: HintPackage, changedBy: string): Promise<HintPackage> {
    const err = validateHintPackage(pack);
    if (err) throw new BadRequestException(err);
    const existing = (await this.getAllHintPackages()).find((p) => p.id === pack.id);
    if (existing) throw new BadRequestException(`A hint pack with id "${pack.id}" already exists`);
    const { error } = await this.supabase.from('hint_packages').insert(this.toRow(pack));
    if (error) throw new BadRequestException(`Could not create hint pack: ${error.message}`);
    await this.audit('hint_package', pack.id, 'create', null, pack, changedBy);
    this.invalidate();
    return pack;
  }

  async updateHintPackage(id: string, patch: Partial<HintPackage>, changedBy: string): Promise<HintPackage> {
    const before = (await this.getAllHintPackages()).find((p) => p.id === id);
    if (!before) throw new NotFoundException('Hint pack not found');
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const next: HintPackage = { ...before, ...defined, id };
    const err = validateHintPackage(next);
    if (err) throw new BadRequestException(err);
    const { error } = await this.supabase
      .from('hint_packages')
      .update({ ...this.toRow(next), updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw new BadRequestException(`Could not update hint pack: ${error.message}`);
    await this.audit('hint_package', id, 'update', before, next, changedBy);
    this.invalidate();
    return next;
  }

  /** Deletes a hint pack. Past orders keep their hint_package_id text, so history stays readable. */
  async deleteHintPackage(id: string, changedBy: string): Promise<{ success: true }> {
    const before = (await this.getAllHintPackages()).find((p) => p.id === id);
    if (!before) throw new NotFoundException('Hint pack not found');
    const { error } = await this.supabase.from('hint_packages').delete().eq('id', id);
    if (error) throw new BadRequestException(`Could not delete hint pack: ${error.message}`);
    await this.audit('hint_package', id, 'delete', before, null, changedBy);
    this.invalidate();
    return { success: true };
  }

  async getAuditLog(limit = 50): Promise<any[]> {
    const { data } = await this.supabase
      .from('plan_config_audit')
      .select('*')
      .order('changed_at', { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 200));
    return data || [];
  }

  private toRow(p: HintPackage) {
    return {
      id: p.id,
      name: p.name.trim(),
      hints: p.hints,
      price_lkr: p.priceLkr,
      active: p.active,
      sort_order: p.sortOrder,
    };
  }

  private async audit(entity: string, entityId: string, action: string, before: unknown, after: unknown, by: string) {
    const { error } = await this.supabase.from('plan_config_audit').insert({
      entity,
      entity_id: entityId,
      action,
      before,
      after,
      changed_by: by,
    });
    if (error) this.logger.warn(`[PlanCatalog] audit write failed: ${error.message}`);
  }
}
