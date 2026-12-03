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
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import {
  CreateProjectDto,
  ProjectsService,
  UpdateBriefDto,
  UpdateProjectDto,
  UpdateScorecardParamDto,
} from './projects.service';

@UseGuards(JwtAuthGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  listProjects(
    @CurrentUser() user: RequestUser,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.projectsService.listProjects(
      user.userId,
      includeArchived !== 'false',
    );
  }

  @Post()
  createProject(@CurrentUser() user: RequestUser, @Body() dto: CreateProjectDto) {
    return this.projectsService.createProject(user.userId, dto);
  }

  @Get(':projectId')
  getProject(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getProjectDetails(projectId, user.userId);
  }

  @Patch(':projectId')
  updateProject(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.updateProject(projectId, user.userId, dto);
  }

  @Patch(':projectId/scorecard')
  updateScorecardParam(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateScorecardParamDto,
  ) {
    return this.projectsService.updateScorecardParam(projectId, user.userId, dto);
  }

  @Put(':projectId/brief')
  updateBrief(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateBriefDto,
  ) {
    return this.projectsService.updateBrief(projectId, user.userId, dto);
  }

  @Delete(':projectId')
  deleteProject(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.deleteProject(projectId, user.userId);
  }
}
