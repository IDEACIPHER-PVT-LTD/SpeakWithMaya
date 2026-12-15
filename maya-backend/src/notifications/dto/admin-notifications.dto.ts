import { Type } from 'class-transformer';
import { LANGUAGE_MODES, type LanguageMode } from '../notification-language.js';
import { FIRST_HOUR, FREQUENCIES, LAST_HOUR, LAST_MONTH_DAY, type Frequency } from '../recurring-schedule.js';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

/** App path only (same rule as the test push): "/x", never another site. */
const APP_PATH = /^\/(?![/\\])[^\s\\]*$/;

export class TextKeyParam {
  @Matches(/^[a-z0-9_]{1,40}$/)
  key!: string;
}

export class NotificationTextDto {
  @IsString() @MaxLength(80) title!: string;
  @IsString() @MaxLength(240) body!: string;
}

/** An edited automatic message. si/en null or missing: use the text in the code for that language. */
export class UpdateNotificationTextDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => NotificationTextDto)
  si?: NotificationTextDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => NotificationTextDto)
  en?: NotificationTextDto | null;
}

export class AdminAudienceDto {
  @IsIn(['all', 'active', 'inactive', 'user'])
  kind!: 'all' | 'active' | 'inactive' | 'user';

  /** Active in / away for this many days (active and inactive only). */
  @ValidateIf((o: AdminAudienceDto) => o.kind === 'active' || o.kind === 'inactive')
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;

  @IsOptional()
  @IsIn(['all', 'starter', 'premium'])
  plan?: 'all' | 'starter' | 'premium';

  /** One learner, by phone number (kind 'user'). */
  @ValidateIf((o: AdminAudienceDto) => o.kind === 'user')
  @IsString()
  @Matches(/^\+?[0-9 ()-]{7,20}$/)
  phone?: string;
}

export class AdminAudiencePreviewDto {
  @ValidateNested()
  @Type(() => AdminAudienceDto)
  audience!: AdminAudienceDto;
}

/** One language of an admin's own automatic message. */
export class RecurringTextDto {
  @IsString() @MinLength(1) @MaxLength(80) title!: string;
  @IsString() @MinLength(1) @MaxLength(200) body!: string;
}

export class SetLanguageModeDto {
  @IsIn(LANGUAGE_MODES)
  mode!: LanguageMode;
}

/** A one-off message: one title and message, sent as typed in whatever language it is written. */
export class AdminCustomSendDto extends AdminAudiencePreviewDto {
  @IsString() @MinLength(1) @MaxLength(80) title!: string;
  @IsString() @MinLength(1) @MaxLength(200) body!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(APP_PATH)
  link?: string;

  @IsIn(['news', 'offer'])
  kind!: 'news' | 'offer';

  /** Also email each learner: news from newsletter@, offers from marketing@. */
  @IsOptional() @IsBoolean() email?: boolean;

  /** Test send: delivers normally without showing in the Sent messages history. */
  @IsOptional() @IsBoolean() isTest?: boolean;
}

export class RecurringIdParam {
  @IsUUID('all', { message: 'Unknown automatic message.' })
  id!: string;
}

/** An admin's own automatic message: Sinhala and English text, a schedule and who gets it. */
export class RecurringMessageDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;

  @ValidateNested()
  @Type(() => RecurringTextDto)
  si!: RecurringTextDto;

  @ValidateNested()
  @Type(() => RecurringTextDto)
  en!: RecurringTextDto;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(APP_PATH)
  link?: string;

  @IsIn(['news', 'offer'])
  kind!: 'news' | 'offer';

  @ValidateNested()
  @Type(() => AdminAudienceDto)
  audience!: AdminAudienceDto;

  @IsIn(FREQUENCIES)
  frequency!: Frequency;

  @IsInt() @Min(FIRST_HOUR) @Max(LAST_HOUR) hour!: number;

  @IsOptional() @IsInt() @Min(0) @Max(6) weekday?: number | null;

  @IsOptional() @IsInt() @Min(1) @Max(LAST_MONTH_DAY) monthDay?: number | null;

  /** Each run is also emailed. */
  @IsOptional() @IsBoolean() email?: boolean;

  @IsBoolean()
  enabled!: boolean;
}
