import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

/**
 * App path only: "/x", never "//host", "/\\host" or "https://…", so a push can't send learners
 * off-site (browsers read a backslash like a slash).
 */
const APP_PATH = /^\/(?![/\\])[^\s\\]*$/;

export class RegisterDeviceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  token!: string;

  @IsIn(['web', 'android', 'ios'])
  platform!: 'web' | 'android' | 'ios';

  /** The app's version, e.g. "1.0.3" (semver characters only). */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9A-Za-z.+-]{1,32}$/)
  appVersion?: string;
}

export class UnregisterDeviceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  token!: string;
}

export class UpdatePreferencesDto {
  @IsOptional() @IsBoolean() reminders?: boolean;
  @IsOptional() @IsBoolean() progress?: boolean;
  @IsOptional() @IsBoolean() offers?: boolean;

  /** 8–20 only: 21:00–08:00 is quiet hours, when no reminder is sent. */
  @IsOptional()
  @IsInt()
  @Min(8)
  @Max(20)
  reminderHour?: number | null;

  /** Where the change was made, stored with offers consent (e.g. "settings", "soft_ask"). */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z_]{1,40}$/)
  source?: string;
}

/** Email kinds a learner can turn off (Account › Notifications). Billing email can't be turned off. */
export class UpdateEmailPreferencesDto {
  @IsOptional() @IsBoolean() weeklyReport?: boolean;
  @IsOptional() @IsBoolean() reminders?: boolean;
  @IsOptional() @IsBoolean() newsAndOffers?: boolean;
}

export class NotificationEventDto {
  @IsUUID()
  logId!: string;

  @IsIn(['opened', 'clicked', 'dismissed'])
  event!: 'opened' | 'clicked' | 'dismissed';
}

export class AdminTestPushDto {
  @IsUUID()
  userId!: string;

  @IsString() @MinLength(1) @MaxLength(80) title!: string;
  @IsString() @MinLength(1) @MaxLength(200) body!: string;

  @IsString()
  @MaxLength(200)
  @Matches(APP_PATH)
  link!: string;
}

export class RunSchedulerDto {
  /** Default true: report what would be sent without sending or logging anything. */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class KillSwitchDto {
  @IsBoolean()
  on!: boolean;
}

/** Planned downtime notice; text typed by the admin. */
export class AdminMaintenanceNoticeDto {
  @IsString() @MinLength(1) @MaxLength(80) title!: string;
  @IsString() @MinLength(1) @MaxLength(200) body!: string;
  @IsISO8601({ strict: true }) startsAt!: string;
  @IsISO8601({ strict: true }) endsAt!: string;
}

/** "New conversations" announcement; text typed by the admin. */
export class AdminAnnounceDto {
  @IsString() @MinLength(1) @MaxLength(80) title!: string;
  @IsString() @MinLength(1) @MaxLength(200) body!: string;
}
