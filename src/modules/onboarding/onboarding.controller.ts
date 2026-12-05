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
import { SurveyQuestionNode } from './onboarding-question-tree.data';
import {
  OnboardingService,
  SubmitSurveyAnswerDto,
} from './onboarding.service';

@UseGuards(JwtAuthGuard)
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get('state')
  getState(@CurrentUser() user: RequestUser) {
    return this.onboardingService.getOrCreateState(user.userId);
  }

  @Post('start-from-chat')
  startFromChat(
    @CurrentUser() user: RequestUser,
    @Body() body: { prompt: string },
  ) {
    return this.onboardingService.startFromChatPrompt(
      user.userId,
      body.prompt || '',
    );
  }

  @Post('answer')
  submitAnswer(
    @CurrentUser() user: RequestUser,
    @Body() dto: SubmitSurveyAnswerDto,
  ) {
    return this.onboardingService.submitAnswer(user.userId, dto);
  }

  @Post('back')
  stepBack(@CurrentUser() user: RequestUser) {
    return this.onboardingService.stepBack(user.userId);
  }

  @Patch('minimize')
  toggleMinimize(
    @CurrentUser() user: RequestUser,
    @Body() body: { minimized: boolean },
  ) {
    return this.onboardingService.toggleMinimizeToCorner(
      user.userId,
      Boolean(body.minimized),
    );
  }

  @UseGuards(AdminGuard)
  @Post('import-questions')
  importQuestions(
    @Body()
    body: {
      nodes: SurveyQuestionNode[];
      mode?: 'merge' | 'replace';
      entryNodeId?: string;
      summary?: string;
    },
    @CurrentUser() user: RequestUser,
  ) {
    return this.onboardingService.importCustomQuestionTree(body.nodes, {
      mode: body.mode,
      entryNodeId: body.entryNodeId,
      summary: body.summary,
      actor: { email: user?.email, name: user?.name },
    });
  }

  @UseGuards(AdminGuard)
  @Get('question-tree')
  getQuestionTreeForAdmin() {
    return this.onboardingService.getQuestionTreeForAdmin();
  }

  @UseGuards(AdminGuard)
  @Get('question-tree/export')
  exportQuestionTree() {
    return this.onboardingService.exportQuestionTree();
  }

  @UseGuards(AdminGuard)
  @Post('question-tree/import')
  importQuestionTree(
    @Body()
    body: {
      nodes: SurveyQuestionNode[];
      mode?: 'merge' | 'replace';
      entryNodeId?: string;
      summary?: string;
    },
    @CurrentUser() user: RequestUser,
  ) {
    return this.onboardingService.importCustomQuestionTree(body.nodes, {
      mode: body.mode,
      entryNodeId: body.entryNodeId,
      summary: body.summary,
      actor: { email: user?.email, name: user?.name },
    });
  }

  @UseGuards(AdminGuard)
  @Get('question-tree/versions')
  listQuestionTreeVersions() {
    return this.onboardingService.listQuestionTreeVersions();
  }

  @UseGuards(AdminGuard)
  @Get('question-tree/versions/:versionNumber')
  getQuestionTreeVersion(@Param('versionNumber') versionNumber: string) {
    return this.onboardingService.getQuestionTreeVersion(Number(versionNumber));
  }

  @UseGuards(AdminGuard)
  @Post('question-tree/versions/:versionNumber/restore')
  restoreQuestionTreeVersion(
    @Param('versionNumber') versionNumber: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.onboardingService.restoreQuestionTreeVersion(
      Number(versionNumber),
      { email: user?.email, name: user?.name },
    );
  }

  @UseGuards(AdminGuard)
  @Put('question-tree/:nodeId')
  updateQuestionNode(
    @Param('nodeId') nodeId: string,
    @Body() patch: Partial<SurveyQuestionNode> & { changeNote?: string },
    @CurrentUser() user: RequestUser,
  ) {
    return this.onboardingService.updateQuestionNode(nodeId, patch, {
      email: user?.email,
      name: user?.name,
    });
  }

  @UseGuards(AdminGuard)
  @Post('question-tree/:nodeId/reset')
  resetQuestionNode(
    @Param('nodeId') nodeId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.onboardingService.resetQuestionNode(nodeId, {
      email: user?.email,
      name: user?.name,
    });
  }

  @Post('reset')
  resetSurvey(
    @CurrentUser() user: RequestUser,
    @Body() body: { initialPrompt?: string },
  ) {
    return this.onboardingService.resetSurvey(user.userId, body.initialPrompt);
  }

  @Post('custom-scenarios')
  generateCustomScenarios(
    @Body() body: { questionId: string; customInput: string },
  ) {
    return this.onboardingService.generateCustomScenarios(
      body.questionId,
      body.customInput,
    );
  }
}
