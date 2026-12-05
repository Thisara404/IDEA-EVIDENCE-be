import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ChatThread,
  ChatThreadDocument,
  Evidence,
  EvidenceDocument,
  FounderProfile,
  FounderProfileDocument,
  IdeaProject,
  IdeaProjectDocument,
  OnboardingSurvey,
  OnboardingSurveyDocument,
  User,
  UserDocument,
  UserRole,
} from '../../schemas';

@Injectable()
export class AdminService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(FounderProfile.name)
    private readonly profileModel: Model<FounderProfileDocument>,
    @InjectModel(IdeaProject.name)
    private readonly projectModel: Model<IdeaProjectDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(ChatThread.name)
    private readonly threadModel: Model<ChatThreadDocument>,
    @InjectModel(OnboardingSurvey.name)
    private readonly surveyModel: Model<OnboardingSurveyDocument>,
  ) {}

  async getOverview() {
    const [
      totalUsers,
      adminCount,
      activeWorkspaces,
      archivedWorkspaces,
      totalEvidence,
      verifiedEvidence,
      totalThreads,
      surveysInProgress,
      surveysCompleted,
      categoryRows,
    ] = await Promise.all([
      this.userModel.countDocuments().exec(),
      this.userModel.countDocuments({ role: 'admin' }).exec(),
      this.projectModel.countDocuments({ status: { $ne: 'archived' } }).exec(),
      this.projectModel.countDocuments({ status: 'archived' }).exec(),
      this.evidenceModel.countDocuments().exec(),
      this.evidenceModel.countDocuments({ isVerifiedEvidence: true }).exec(),
      this.threadModel.countDocuments().exec(),
      this.surveyModel.countDocuments({ status: 'in_progress' }).exec(),
      this.surveyModel.countDocuments({ status: 'completed' }).exec(),
      this.projectModel
        .aggregate([
          { $match: { status: { $ne: 'archived' } } },
          { $group: { _id: '$category', count: { $sum: 1 } } },
        ])
        .exec(),
    ]);

    const categories: Record<string, number> = {
      physical_product: 0,
      service: 0,
      software: 0,
      marketplace: 0,
    };
    for (const row of categoryRows) {
      if (row?._id) {
        categories[String(row._id)] = Number(row.count) || 0;
      }
    }

    return {
      totalUsers,
      adminCount,
      founderCount: Math.max(0, totalUsers - adminCount),
      activeWorkspaces,
      archivedWorkspaces,
      totalEvidence,
      verifiedEvidence,
      totalThreads,
      surveysInProgress,
      surveysCompleted,
      categories,
    };
  }

  async listUsers() {
    const [users, projectCounts, profiles] = await Promise.all([
      this.userModel
        .find()
        .select('email name role authProvider avatarUrl currentProcessStage createdAt')
        .sort({ createdAt: -1 })
        .limit(200)
        .lean()
        .exec(),
      this.projectModel
        .aggregate([
          { $match: { status: { $ne: 'archived' } } },
          { $group: { _id: '$ownerId', count: { $sum: 1 } } },
        ])
        .exec(),
      this.profileModel
        .find()
        .select('userId careerRole company domain')
        .lean()
        .exec(),
    ]);

    const countByOwner = new Map<string, number>();
    for (const row of projectCounts) {
      if (row?._id) countByOwner.set(String(row._id), Number(row.count) || 0);
    }

    const profileByUser = new Map<string, any>();
    for (const p of profiles) {
      if (p?.userId) profileByUser.set(String(p.userId), p);
    }

    return users.map((u: any) => {
      const id = String(u._id);
      const prof = profileByUser.get(id);
      return {
        id,
        email: u.email,
        name: u.name,
        role: u.role || 'founder',
        authProvider: u.authProvider || 'local',
        avatarUrl: u.avatarUrl || '',
        currentProcessStage: u.currentProcessStage || 'onboarding_survey',
        workspaceCount: countByOwner.get(id) || 0,
        careerRole: prof?.careerRole || '',
        company: prof?.company || '',
        createdAt: u.createdAt,
      };
    });
  }

  async updateUserRole(
    targetUserId: string,
    role: UserRole,
    actingAdminId: string,
  ) {
    if (!Types.ObjectId.isValid(targetUserId)) {
      throw new BadRequestException('Invalid user id');
    }
    if (role !== 'founder' && role !== 'admin') {
      throw new BadRequestException('Role must be founder or admin');
    }
    if (targetUserId === actingAdminId && role !== 'admin') {
      throw new BadRequestException(
        'You cannot remove your own admin role while signed in.',
      );
    }

    const updated = await this.userModel
      .findByIdAndUpdate(
        targetUserId,
        { $set: { role } },
        { new: true },
      )
      .select('email name role authProvider currentProcessStage')
      .exec();

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    return {
      id: updated._id.toString(),
      email: updated.email,
      name: updated.name,
      role: updated.role,
    };
  }
}
