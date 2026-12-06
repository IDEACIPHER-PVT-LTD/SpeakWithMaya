import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class UpdatePremiumConfigDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  priceLkr?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  introPriceLkr?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(24)
  introMonths?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  hintsPerPeriod?: number;
}

export class CreateHintPackageDto {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,39}$/)
  id!: string;

  @IsString()
  @MaxLength(40)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(100_000)
  hints!: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  priceLkr!: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateHintPackageDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  hints?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  priceLkr?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}
