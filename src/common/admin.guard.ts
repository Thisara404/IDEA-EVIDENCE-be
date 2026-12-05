import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { RequestUser } from './current-user.decorator';

/**
 * Restricts a route to users whose JWT carries role === 'admin'.
 * Must run after JwtAuthGuard (controller-level guards run before route-level guards).
 *
 * Used on endpoints that write global content (frameworks, experiment templates, survey
 * nodes). That content is shown to every founder and fed into the coach agent's context,
 * so letting any user write it would allow cross-user prompt injection.
 *
 * Note: the role is read from the JWT, so a user promoted in the database must sign in
 * again before the new role takes effect.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user as RequestUser | undefined;
    if (user?.role === 'admin') {
      return true;
    }
    throw new ForbiddenException('Admin access required');
  }
}
