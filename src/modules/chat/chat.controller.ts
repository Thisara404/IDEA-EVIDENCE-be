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
  ChatService,
  CreateThreadDto,
  SendMessageDto,
  UpdateThreadDto,
} from './chat.service';

@UseGuards(JwtAuthGuard)
@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('threads')
  listThreads(@CurrentUser() user: RequestUser) {
    return this.chatService.listThreads(user.userId);
  }

  @Post('threads')
  createThread(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateThreadDto,
  ) {
    return this.chatService.createThread(user.userId, dto);
  }

  @Get('threads/:threadId')
  getThread(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
  ) {
    return this.chatService.getThread(threadId, user.userId);
  }

  @Patch('threads/:threadId')
  updateThread(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
    @Body() dto: UpdateThreadDto,
  ) {
    return this.chatService.updateThread(threadId, user.userId, dto);
  }

  @Post('threads/:threadId/messages')
  sendMessage(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.chatService.sendMessage(threadId, user.userId, dto);
  }

  /** Executes an approval card proposed by the coach agent (server-side payload only). */
  @Post('threads/:threadId/messages/:messageId/cards/:cardId/apply')
  applyCard(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
    @Param('messageId') messageId: string,
    @Param('cardId') cardId: string,
  ) {
    return this.chatService.applyCard(threadId, messageId, cardId, user.userId);
  }

  @Delete('threads/:threadId/messages/:messageId')
  deleteMessage(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.chatService.deleteMessage(threadId, messageId, user.userId);
  }

  @Delete('threads/:threadId')
  deleteThread(
    @CurrentUser() user: RequestUser,
    @Param('threadId') threadId: string,
  ) {
    return this.chatService.deleteThread(threadId, user.userId);
  }
}
