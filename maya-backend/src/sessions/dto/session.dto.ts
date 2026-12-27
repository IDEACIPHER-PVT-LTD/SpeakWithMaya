import { ArrayMaxSize, IsString, IsBoolean, IsOptional, IsNumber, IsArray, ValidateNested, Matches, IsIn, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateSessionTokenDto {
  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsString()
  topic?: string;

  @IsOptional()
  @IsString()
  level?: string;

  /**
   * Silence (ms) the app waits before reporting the end of the learner's turn. Sent by apps with
   * level-adaptive turn-taking; the server adds the rest of the level's pause (live/turn-taking.ts).
   */
  @IsOptional()
  @IsNumber()
  clientSilenceMs?: number;

  @IsOptional()
  @IsString()
  goal?: string;

  @IsOptional()
  @IsString()
  mode?: string;

  @IsOptional()
  @IsNumber()
  durationSeconds?: number;

  @IsOptional()
  @IsString()
  languageMode?: string;

  @IsOptional()
  @IsString()
  sinhalaStyle?: 'smart' | 'balanced' | 'deep_guidance';

  @IsOptional()
  aiSuggestions?: boolean;

  @IsOptional()
  @IsString()
  aiCorrectionMode?: 'let_me_speak' | 'keep_on_track' | 'correct_instantly' | string;

  @IsOptional()
  @IsString()
  scenarioId?: string;

  @IsOptional()
  @IsString()
  userName?: string;

  @IsOptional()
  isIntroCall?: boolean;

  @IsOptional()
  @IsString()
  challenge?: string;

  @IsOptional()
  @IsString()
  dailyGoal?: string;

  @IsOptional()
  @IsString()
  memory?: string;

  @IsOptional()
  @IsString()
  roadmapLevelId?: string;

  @IsOptional()
  @IsNumber()
  levelNumber?: number;

  @IsOptional()
  isReconnect?: boolean;

  @IsOptional()
  @IsArray()
  practicePoints?: string[];

  @IsOptional()
  @IsString()
  canonicalContent?: string;

  @IsOptional()
  @IsNumber()
  passingScorePercent?: number;

  @IsOptional()
  @IsString()
  scenarioPrompt?: string;

  @IsOptional()
  @IsString()
  openingMode?: 'maya_explains_first' | 'maya_in_character' | 'user_starts';

  @IsOptional()
  @IsString()
  openingLine?: string;

  @IsOptional()
  @IsString()
  scenarioTitle?: string;

  @IsOptional()
  @IsString()
  scenarioBriefing?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emotionTags?: string[];

  @IsOptional()
  @IsString()
  userRole?: string;

  @IsOptional()
  @IsString()
  mayaRole?: string;

  @IsOptional()
  @IsString()
  goalTitle?: string;

  @IsOptional()
  @IsString()
  goalDescription?: string;
}



export class SessionTokensDto {
  @IsOptional()
  @IsNumber()
  promptTokens?: number;

  @IsOptional()
  @IsNumber()
  responseTokens?: number;

  @IsOptional()
  @IsNumber()
  textInTokens?: number;

  @IsOptional()
  @IsNumber()
  audioInTokens?: number;

  @IsOptional()
  @IsNumber()
  textOutTokens?: number;

  @IsOptional()
  @IsNumber()
  audioOutTokens?: number;

  @IsOptional()
  @IsNumber()
  thoughtsTokens?: number;

  @IsOptional()
  @IsNumber()
  totalTokens?: number;
}

export class TurnDto {
  @IsString()
  role!: 'user' | 'model';

  @IsString()
  text!: string;

  @IsOptional()
  @IsString()
  timestamp?: string;
}

export class GrammarCorrectionDto {
  @IsString()
  studentSaid!: string;

  @IsString()
  moreNatural!: string;

  @IsString()
  explanation!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlightWords?: string[];
}

export class ScoresDto {
  @IsOptional()
  @IsNumber()
  overall?: number;

  @IsOptional()
  @IsNumber()
  fluency?: number;

  @IsOptional()
  @IsNumber()
  grammar?: number;

  @IsOptional()
  @IsNumber()
  pronunciation?: number;
}

export class FinishSessionDto {
  @IsNumber()
  durationSeconds!: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => SessionTokensDto)
  tokensUsed?: SessionTokensDto;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TurnDto)
  turns?: TurnDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GrammarCorrectionDto)
  grammarCorrections?: GrammarCorrectionDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GrammarCorrectionDto)
  rephraseSuggestions?: GrammarCorrectionDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ScoresDto)
  scores?: ScoresDto;

  @IsOptional()
  @IsString()
  userName?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  topic?: string;

  @IsOptional()
  @IsString()
  languageMode?: string;

  @IsOptional()
  @IsString()
  sinhalaStyle?: string;

  @IsOptional()
  @IsNumber()
  hintsUsedCount?: number;

  /** Streak bonus XP shown during the call; validated + capped on the server. */
  @IsOptional()
  @IsNumber()
  clientStreakBonusXp?: number;

  @IsOptional()
  isIntroCall?: boolean;

  @IsOptional()
  @IsString()
  roadmapLevelId?: string;

  @IsOptional()
  @IsNumber()
  levelNumber?: number;

  @IsOptional()
  @IsString()
  scenarioId?: string;

  @IsOptional()
  @IsString()
  scenarioTitle?: string;

  @IsOptional()
  @IsString()
  disconnectReason?: string;

  @IsOptional()
  @IsString()
  micPermission?: string;

  @IsOptional()
  @IsBoolean()
  micMuted?: boolean;

  @IsOptional()
  @IsBoolean()
  hasUserSpoken?: boolean;

  @IsOptional()
  @IsString()
  guideStatus?: string;
}

export class QueryUsageDto {
  @IsOptional()
  @IsString()
  range?: string; // 'today' | '7d' | '30d' | 'custom'

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  model?: string;

  /** range=custom: first day (Sri Lanka date, YYYY-MM-DD), inclusive */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  /** range=custom: last day (Sri Lanka date, YYYY-MM-DD), inclusive */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  pageSize?: string;
}

export class TranslateDto {
  @IsString()
  @MaxLength(5000)
  text!: string;

  @IsOptional()
  @IsString()
  targetLang?: string;

  @IsOptional()
  @IsString()
  sourceLang?: string;
}

export class UseHintDto {
  @IsString()
  @MaxLength(64)
  sessionId!: string;

  /** Identifies the hint (e.g. the AI question or turn index), so opening it again is free. */
  @IsString()
  @MaxLength(300)
  turnKey!: string;
}

export class GenerateHintDto {
  @IsString()
  @MaxLength(5000)
  question!: string;

  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsString()
  topic?: string;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsString()
  scenarioId?: string;

  @IsOptional()
  @IsString()
  userName?: string;

  @IsOptional()
  isPrefetch?: boolean;
}

export class SessionAnalysisTurnDto {
  @IsString()
  role!: 'user' | 'model';

  @IsString()
  @MaxLength(10_000)
  text!: string;

  @IsOptional()
  @IsNumber()
  turnIndex?: number;

  @IsOptional()
  @IsString()
  timestamp?: string;
}

export class AnalyzeSessionDto {
  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => SessionAnalysisTurnDto)
  turns!: SessionAnalysisTurnDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  activeHints?: string[];

  @IsOptional()
  @IsString()
  topic?: string;

  @IsOptional()
  @IsString()
  scenarioId?: string;

  @IsOptional()
  @IsString()
  scenarioTitle?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsString()
  level?: string;
}

export class SessionTtsDto {
  @IsString()
  text!: string;

  @IsOptional()
  @IsString()
  voice?: string;

  /** 'webm' (Opus, ~10x smaller) when the client can play it; WAV otherwise (default). */
  @IsOptional()
  @IsIn(['webm', 'wav'])
  format?: 'webm' | 'wav';
}

export class SessionReviewDto {
  @IsString()
  sessionId!: string;

  @IsNumber()
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  feedback?: string;

  @IsOptional()
  @IsString()
  roadmapLevelId?: string;
}

