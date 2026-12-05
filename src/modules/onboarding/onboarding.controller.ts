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
  importQuestions(@Body() body: { nodes: SurveyQuestionNode[] }) {
    return this.onboardingService.importCustomQuestionTree(body.nodes);
  }

  @UseGuards(AdminGuard)
  @Get('question-tree')
  getQuestionTreeForAdmin() {
    return this.onboardingService.getQuestionTreeForAdmin();
  }

  @UseGuards(AdminGuard)
  @Put('question-tree/:nodeId')
  updateQuestionNode(
    @Param('nodeId') nodeId: string,
    @Body() patch: Partial<SurveyQuestionNode>,
  ) {
    return this.onboardingService.updateQuestionNode(nodeId, patch);
  }

  @UseGuards(AdminGuard)
  @Post('question-tree/:nodeId/reset')
  resetQuestionNode(@Param('nodeId') nodeId: string) {
    return this.onboardingService.resetQuestionNode(nodeId);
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
