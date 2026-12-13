import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class RefreshDto {
    /** Scripts send it here. The web app sends none: its refresh token is in an HttpOnly cookie. */
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    @MaxLength(2048)
    refreshToken?: string;
}
