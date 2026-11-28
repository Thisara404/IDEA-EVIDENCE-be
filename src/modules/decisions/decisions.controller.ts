import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { DecisionsService, RecordDecisionDto } from './decisions.service';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId')
export class DecisionsController {
  constructor(private readonly decisionsService: DecisionsService) {}

  @Get('dashboard')
  getDashboard(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.decisionsService.getProjectDashboard(projectId, user.userId);
  }

  @Get('summary-report')
  getSummaryReport(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.decisionsService.getValidationSummaryReport(
      projectId,
      user.userId,
    );
  }

  @Post('decisions')
  recordDecision(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: RecordDecisionDto,
  ) {
    return this.decisionsService.recordDecision(projectId, user.userId, dto);
  }
}
