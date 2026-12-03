import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcryptjs';
import { Model, Types } from 'mongoose';
import {
  ExperienceMode,
  FounderProfile,
  FounderProfileDocument,
  User,
  UserDocument,
} from '../../schemas';

export interface RegisterDto {
  email: string;
  name: string;
  password: string;
  experienceMode?: ExperienceMode;
  founderGoals?: string[];
  industryBackground?: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface GoogleLoginDto {
  idToken?: string;
  email?: string;
  name?: string;
  googleId?: string;
  avatarUrl?: string;
}

export interface UpdateProfileDto {
  name?: string;
  avatarUrl?: string;
  experienceMode?: ExperienceMode;
  founderGoals?: string[];
  industryBackground?: string;
  careerRole?: string;
  company?: string;
  phoneNumber?: string;
  address?: string;
  domain?: string;
  educationBackground?: string;
  pastProjects?: string;
  yearsExperience?: string;
  linkedinOrWebsite?: string;
  profileCompleted?: boolean;
  profilePromptDismissed?: boolean;
  onboardingCompleted?: boolean;
  currentProcessStage?: string;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(FounderProfile.name)
    private readonly profileModel: Model<FounderProfileDocument>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async googleLogin(dto: GoogleLoginDto) {
    let email = dto.email?.toLowerCase().trim() || '';
    let name = dto.name?.trim() || '';
    let googleId = dto.googleId || '';
    let avatarUrl = dto.avatarUrl || '';

    // If a real Google OAuth ID token is provided, verify it against Google's tokeninfo endpoint
    if (dto.idToken) {
      try {
        const res = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(dto.idToken)}`,
        );
        if (!res.ok) {
          throw new UnauthorizedException('Invalid Google ID Token');
        }
        const payload: any = await res.json();
        const configuredClientId = this.configService
          .get<string>('GOOGLE_CLIENT_ID', '')
          .trim();
        if (configuredClientId && payload.aud !== configuredClientId) {
          throw new UnauthorizedException('Google ID Token audience mismatch');
        }
        email = (payload.email || '').toLowerCase().trim();
        name = payload.name || email.split('@')[0];
        googleId = payload.sub || '';
        avatarUrl = payload.picture || '';
      } catch (err) {
        if (err instanceof UnauthorizedException) throw err;
        throw new UnauthorizedException('Could not verify Google OAuth token');
      }
    }

    if (!email) {
      throw new BadRequestException('Google account email is required');
    }
    if (!name) {
      name = email.split('@')[0];
    }

    let user = await this.userModel.findOne({ email }).exec();
    if (!user) {
      const randomSecret = await bcrypt.hash(
        googleId || `google-oauth-${Date.now()}`,
        10,
      );
      user = await this.userModel.create({
        email,
        name,
        passwordHash: randomSecret,
        role: 'founder',
        authProvider: 'google',
        googleId: googleId || `google_${Date.now()}`,
        avatarUrl,
        currentProcessStage: 'onboarding_survey',
      });
    } else {
      user.authProvider = 'google';
      if (googleId) user.googleId = googleId;
      if (avatarUrl) user.avatarUrl = avatarUrl;
      await user.save();
    }

    let profile = await this.profileModel.findOne({ userId: user._id }).exec();
    if (!profile) {
      profile = await this.profileModel.create({
        userId: user._id,
        experienceMode: 'beginner',
        founderGoals: [],
        industryBackground: '',
        onboardingCompleted: false,
      });
    }

    const tokens = await this.issueTokens(user);
    return {
      user: this.sanitizeUser(user),
      profile: this.formatProfile(user, profile),
      ...tokens,
    };
  }

  async register(dto: RegisterDto) {
    if (!dto.email || !dto.password || !dto.name) {
      throw new BadRequestException('Email, name, and password are required');
    }
    const normalizedEmail = dto.email.toLowerCase().trim();
    const existing = await this.userModel.findOne({ email: normalizedEmail }).exec();
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.userModel.create({
      email: normalizedEmail,
      name: dto.name.trim(),
      passwordHash,
      role: 'founder',
      authProvider: 'local',
      currentProcessStage: 'onboarding_survey',
    });

    const profile = await this.profileModel.create({
      userId: user._id,
      experienceMode: dto.experienceMode || 'beginner',
      founderGoals: dto.founderGoals || [],
      industryBackground: dto.industryBackground || '',
      onboardingCompleted: false,
    });

    const tokens = await this.issueTokens(user);
    return {
      user: this.sanitizeUser(user),
      profile: this.formatProfile(user, profile),
      ...tokens,
    };
  }

  async login(dto: LoginDto) {
    if (!dto.email || !dto.password) {
      throw new BadRequestException('Email and password are required');
    }
    const normalizedEmail = dto.email.toLowerCase().trim();
    const user = await this.userModel.findOne({ email: normalizedEmail }).exec();
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    let profile = await this.profileModel.findOne({ userId: user._id }).exec();
    if (!profile) {
      profile = await this.profileModel.create({
        userId: user._id,
        experienceMode: 'beginner',
        onboardingCompleted: false,
      });
    }

    const tokens = await this.issueTokens(user);
    return {
      user: this.sanitizeUser(user),
      profile: this.formatProfile(user, profile),
      ...tokens,
    };
  }

  async getMe(userId: string) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    let profile = await this.profileModel.findOne({ userId: user._id }).exec();
    if (!profile) {
      profile = await this.profileModel.create({
        userId: user._id,
        experienceMode: 'beginner',
        onboardingCompleted: false,
      });
    }
    return {
      user: this.sanitizeUser(user),
      profile: this.formatProfile(user, profile),
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    let userModified = false;
    if (dto.name?.trim()) {
      user.name = dto.name.trim();
      userModified = true;
    }
    if (typeof dto.avatarUrl === 'string') {
      if (dto.avatarUrl.length > 300000) {
        throw new BadRequestException(
          'Profile picture payload is too large (max 300KB)',
        );
      }
      user.avatarUrl = dto.avatarUrl.trim();
      userModified = true;
    }
    if (dto.currentProcessStage) {
      user.currentProcessStage = dto.currentProcessStage;
      userModified = true;
    }
    if (userModified) {
      await user.save();
    }

    const updateFields: Partial<FounderProfile> = {};
    if (dto.experienceMode && ['beginner', 'advanced'].includes(dto.experienceMode)) {
      updateFields.experienceMode = dto.experienceMode;
    }
    if (Array.isArray(dto.founderGoals)) {
      updateFields.founderGoals = dto.founderGoals;
    }
    const stringFields: Array<
      | 'industryBackground'
      | 'careerRole'
      | 'company'
      | 'phoneNumber'
      | 'address'
      | 'domain'
      | 'educationBackground'
      | 'pastProjects'
      | 'yearsExperience'
      | 'linkedinOrWebsite'
    > = [
      'industryBackground',
      'careerRole',
      'company',
      'phoneNumber',
      'address',
      'domain',
      'educationBackground',
      'pastProjects',
      'yearsExperience',
      'linkedinOrWebsite',
    ];
    for (const key of stringFields) {
      if (typeof dto[key] === 'string') {
        updateFields[key] = dto[key].trim();
      }
    }
    if (typeof dto.profileCompleted === 'boolean') {
      updateFields.profileCompleted = dto.profileCompleted;
    }
    if (typeof dto.profilePromptDismissed === 'boolean') {
      updateFields.profilePromptDismissed = dto.profilePromptDismissed;
    }
    if (typeof dto.onboardingCompleted === 'boolean') {
      updateFields.onboardingCompleted = dto.onboardingCompleted;
    }

    const profile = await this.profileModel
      .findOneAndUpdate(
        { userId: new Types.ObjectId(userId) },
        { $set: updateFields },
        { new: true, upsert: true },
      )
      .exec();

    return {
      user: this.sanitizeUser(user),
      profile: this.formatProfile(user, profile),
    };
  }

  private formatProfile(user: UserDocument, profile: FounderProfileDocument) {
    const raw =
      typeof (profile as any).toObject === 'function'
        ? (profile as any).toObject()
        : { ...profile };

    const checks = [
      Boolean(user.name?.trim()),
      Boolean(user.avatarUrl?.trim()),
      Boolean(raw.careerRole?.trim()),
      Boolean(raw.company?.trim()),
      Boolean(raw.phoneNumber?.trim()),
      Boolean(raw.address?.trim()),
      Boolean(raw.domain?.trim() || raw.industryBackground?.trim()),
      Boolean(raw.educationBackground?.trim()),
      Boolean(raw.pastProjects?.trim()),
    ];
    const filled = checks.filter(Boolean).length;
    const profileCompletionPercent = Math.round(
      (filled / checks.length) * 100,
    );

    return {
      ...raw,
      profileCompletionPercent,
    };
  }

  private async issueTokens(user: UserDocument) {
    const payload = {
      sub: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
    };
    const accessToken = await this.jwtService.signAsync(payload, { expiresIn: '7d' });
    return { accessToken };
  }

  private sanitizeUser(user: UserDocument) {
    return {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      authProvider: user.authProvider || 'local',
      avatarUrl: user.avatarUrl || '',
      currentProcessStage: user.currentProcessStage || 'onboarding_survey',
    };
  }
}
