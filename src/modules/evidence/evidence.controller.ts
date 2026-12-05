import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { CreateEvidenceDto, EvidenceService } from './evidence.service';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/evidence')
export class EvidenceController {
  constructor(private readonly evidenceService: EvidenceService) {}

  @Get()
  listEvidence(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Query('hypothesisId') hypothesisId?: string,
    @Query('experimentId') experimentId?: string,
  ) {
    return this.evidenceService.listEvidence(projectId, user.userId, {
      hypothesisId,
      experimentId,
    });
  }

  @Post()
  createEvidence(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: CreateEvidenceDto,
  ) {
    return this.evidenceService.createEvidence(projectId, user.userId, dto);
  }

  @Get('evaluate/:hypothesisId')
  evaluateHypothesis(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('hypothesisId') hypothesisId: string,
  ) {
    return this.evidenceService.evaluateHypothesisForUser(
      projectId,
      hypothesisId,
      user.userId,
    );
  }

  @Delete(':evidenceId')
  deleteEvidence(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
  ) {
    return this.evidenceService.deleteEvidence(
      projectId,
      evidenceId,
      user.userId,
    );
  }
}
