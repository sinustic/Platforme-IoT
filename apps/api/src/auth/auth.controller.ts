import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
} from '@nestjs/common';
import { LoginDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { CurrentPrincipal, Public } from './decorators.js';
import type { Principal } from './principal.js';

@ApiTags('Connexion')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @Get('me')
  me(@CurrentPrincipal() principal: Principal) {
    if (principal.kind !== 'user')
      throw new ForbiddenException('réservé aux comptes utilisateur');
    return this.auth.me(principal);
  }
}
