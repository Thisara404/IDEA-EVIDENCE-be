import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import {
  CreateExperimentDto,
  ExperimentsService,
  UpdateExperimentDto,
} from './experiments.service';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/experiments')
export class ExperimentsController {
  constructor(private readonly experimentsService: ExperimentsService) {}

  @Get()
  listExperiments(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.experimentsService.listExperiments(projectId, user.userId);
  }

  @Post()
  createExperiment(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: CreateExperimentDto,
  ) {
    return this.experimentsService.createExperiment(projectId, user.userId, dto);
  }

  @Patch(':experimentId')
  updateExperiment(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @Body() dto: UpdateExperimentDto,
  ) {
    return this.experimentsService.updateExperiment(
      projectId,
      experimentId,
      user.userId,
      dto,
    );
  }

  @Delete(':experimentId')
  deleteExperiment(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
  ) {
    return this.experimentsService.deleteExperiment(
      projectId,
      experimentId,
      user.userId,
    );
  }
}
