import { Type } from 'class-transformer';
import { LANGUAGE_MODES, type LanguageMode } from '../notification-language.js';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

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

/** One language of a custom message; both blank means not written in that language. */
export class CustomTextDto {
  @IsString() @MaxLength(80) title!: string;
  @IsString() @MaxLength(200) body!: string;
}

export class SetLanguageModeDto {
  @IsIn(LANGUAGE_MODES)
  mode!: LanguageMode;
}

export class AdminCustomSendDto extends AdminAudiencePreviewDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomTextDto)
  si?: CustomTextDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => CustomTextDto)
  en?: CustomTextDto | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(APP_PATH)
  link?: string;

  @IsIn(['news', 'offer'])
  kind!: 'news' | 'offer';
}
