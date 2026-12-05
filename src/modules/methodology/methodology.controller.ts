import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../../common/admin.guard';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { MethodologyService } from './methodology.service';

@UseGuards(JwtAuthGuard)
@Controller()
export class MethodologyController {
  constructor(private readonly methodologyService: MethodologyService) {}

  @Get('methodology/frameworks')
  listFrameworks() {
    return this.methodologyService.listFrameworks(false);
  }

  @UseGuards(AdminGuard)
  @Put('methodology/frameworks')
  upsertFramework(@Body() dto: any) {
    return this.methodologyService.upsertFramework(dto);
  }

  @Get('methodology/experiment-templates')
  listTemplates() {
    return this.methodologyService.listExperimentTemplates(false);
  }

  @UseGuards(AdminGuard)
  @Put('methodology/experiment-templates')
  upsertTemplate(@Body() dto: any) {
    return this.methodologyService.upsertExperimentTemplate(dto);
  }

  @Get('projects/:projectId/recommendations')
  getProjectRecommendations(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.methodologyService.getProjectRecommendations(projectId, user.userId);
  }

  @Post('projects/:projectId/recommendations/generate')
  generateProjectRecommendations(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.methodologyService.generateProjectRecommendations(
      projectId,
      user.userId,
    );
  }

  @Patch('projects/:projectId/recommendations/:recId')
  updateRecommendationStatus(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('recId') recId: string,
    @Body() body: { status: 'recommended' | 'accepted' | 'rejected' },
  ) {
    return this.methodologyService.updateRecommendationStatus(
      projectId,
      recId,
      user.userId,
      body.status,
    );
  }
}
