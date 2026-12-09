import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { recordLoginFailure, clearLoginFailures } from '../../common/guards/login-throttle.guard';

@Injectable()
export class LocalAuthGuard extends AuthGuard('local') {
  // Count wrong-credential attempts for the login throttle (LoginThrottleGuard reads the counter).
  handleRequest(err: any, user: any, info: any, context: any, status?: any) {
    const req = context.switchToHttp().getRequest();
    if (err || !user) {
      recordLoginFailure(req);
    } else {
      clearLoginFailures(req);
    }
    return super.handleRequest(err, user, info, context, status);
  }
}
