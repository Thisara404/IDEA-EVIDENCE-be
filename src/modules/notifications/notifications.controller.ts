import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../../common/admin.guard';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { DropoffEmailService } from './dropoff-email.service';

/**
 * Cross-user journey tracking and reminder emails. Admin-only: the tracker lists every
 * founder's name and email, and the trigger sends email to every dropped-off user.
 */
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly dropoffEmailService: DropoffEmailService) {}

  @Get('dropoff-tracker')
  getTracker() {
    return this.dropoffEmailService.getJourneyTrackerDashboard();
  }

  @Post('trigger-dropoff-check')
  triggerCheck() {
    return this.dropoffEmailService.scanAndSendDropoffEmails(true);
  }
}
