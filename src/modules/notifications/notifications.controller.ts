import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { DropoffEmailService } from './dropoff-email.service';

@UseGuards(JwtAuthGuard)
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
