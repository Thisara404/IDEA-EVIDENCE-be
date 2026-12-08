import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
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

  @Get('methodology/benchmarks')
  listBenchmarks(@Query('group') group?: 'it' | 'non_it') {
    return this.methodologyService.listBenchmarks(group);
  }

  @UseGuards(AdminGuard)
  @Get('methodology/benchmarks/export')
  exportBenchmarks() {
    return this.methodologyService.exportBenchmarks();
  }

  @UseGuards(AdminGuard)
  @Post('methodology/benchmarks/import')
  importBenchmarks(
    @Body() body: { benchmarks: any[]; mode?: 'merge' | 'replace' },
  ) {
    return this.methodologyService.importBenchmarks(body);
  }

  @UseGuards(AdminGuard)
  @Post('methodology/benchmarks/reset')
  resetDefaultBenchmarks() {
    return this.methodologyService.resetDefaultBenchmarks();
  }

  @UseGuards(AdminGuard)
  @Patch('methodology/benchmarks/:slug/default')
  setDefaultBenchmark(@Param('slug') slug: string) {
    return this.methodologyService.setDefaultBenchmark(slug);
  }

  @UseGuards(AdminGuard)
  @Delete('methodology/benchmarks/:slug')
  deleteBenchmark(@Param('slug') slug: string) {
    return this.methodologyService.deleteBenchmark(slug);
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
