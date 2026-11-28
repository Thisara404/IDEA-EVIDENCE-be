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
  CreateHypothesisDto,
  HypothesesService,
  UpdateHypothesisDto,
} from './hypotheses.service';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/hypotheses')
export class HypothesesController {
  constructor(private readonly hypothesesService: HypothesesService) {}

  @Get()
  listHypotheses(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.hypothesesService.listHypotheses(projectId, user.userId);
  }

  @Post()
  createHypothesis(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: CreateHypothesisDto,
  ) {
    return this.hypothesesService.createHypothesis(projectId, user.userId, dto);
  }

  @Post('batch')
  createBatch(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() body: { hypotheses: CreateHypothesisDto[] },
  ) {
    return this.hypothesesService.createBatchHypotheses(
      projectId,
      user.userId,
      body.hypotheses,
    );
  }

  @Patch(':hypothesisId')
  updateHypothesis(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('hypothesisId') hypothesisId: string,
    @Body() dto: UpdateHypothesisDto,
  ) {
    return this.hypothesesService.updateHypothesis(
      projectId,
      hypothesisId,
      user.userId,
      dto,
    );
  }

  @Delete(':hypothesisId')
  deleteHypothesis(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('hypothesisId') hypothesisId: string,
  ) {
    return this.hypothesesService.deleteHypothesis(
      projectId,
      hypothesisId,
      user.userId,
    );
  }
}
