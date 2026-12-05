import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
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

/** Only the Google-signed ID token is trusted; any other client-sent identity fields are ignored. */
export interface GoogleLoginDto {
  idToken?: string;
}

export interface VerifiedGoogleIdentity {
  googleId: string;
  email: string;
  name: string;
  picture: string;
}

const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/**
 * Validates claims returned by Google's tokeninfo endpoint. Throws UnauthorizedException
 * unless the token was issued by Google, for this app, is unexpired, and the email is verified.
 */
export function validateGoogleIdTokenClaims(
  payload: any,
  expectedClientId: string,
  nowMs: number = Date.now(),
): VerifiedGoogleIdentity {
  if (!payload || typeof payload !== 'object') {
    throw new UnauthorizedException('Invalid Google ID token');
  }
  if (!expectedClientId || payload.aud !== expectedClientId) {
    throw new UnauthorizedException('Google ID token was not issued for this app');
  }
  if (!GOOGLE_ISSUERS.includes(payload.iss)) {
    throw new UnauthorizedException('Google ID token has an invalid issuer');
  }
  const expSeconds = Number(payload.exp);
  if (!Number.isFinite(expSeconds) || expSeconds * 1000 <= nowMs) {
    throw new UnauthorizedException('Google ID token has expired');
  }
  if (payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new UnauthorizedException('Google account email is not verified');
  }
  const googleId = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
  if (!googleId || !email) {
    throw new UnauthorizedException('Google ID token is missing the account id or email');
  }
  const name = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim()
    : email.split('@')[0];
  const picture = typeof payload.picture === 'string' ? payload.picture : '';
  return { googleId, email, name, picture };
}

/** Real Google account ids (`sub`) are numeric; older records may hold dev placeholders. */
function isRealGoogleSub(value: string | undefined | null): boolean {
  return typeof value === 'string' && /^\d+$/.test(value);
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
    // Identity comes only from a Google-signed ID token; client-sent email/name are never trusted.
    const { googleId, email, name, picture } = await this.verifyGoogleIdToken(dto?.idToken);

    let user =
      (await this.userModel.findOne({ googleId }).exec()) ||
      (await this.userModel.findOne({ email }).exec());
    const isConfiguredAdmin = this.isConfiguredAdminEmail(email);
    if (!user) {
      user = await this.userModel.create({
        email,
        name,
        passwordHash: await this.unusablePasswordHash(),
        role: isConfiguredAdmin ? 'admin' : 'founder',
        authProvider: 'google',
        googleId,
        avatarUrl: picture,
        currentProcessStage: 'onboarding_survey',
      });
    } else {
      if (isRealGoogleSub(user.googleId) && user.googleId !== googleId) {
        throw new UnauthorizedException(
          'This email is already linked to a different Google account',
        );
      }
      if (user.googleId !== googleId) {
        // First verified link to this Google account. Any password set before the email was
        // proven (pre-registration by someone else, or the old guessable Google-derived
        // secret) is discarded so it cannot be used to get into the account.
        user.passwordHash = await this.unusablePasswordHash();
        user.googleId = googleId;
      }
      user.authProvider = 'google';
      if (isConfiguredAdmin && user.role !== 'admin') {
        user.role = 'admin';
      }
      if (picture) user.avatarUrl = picture;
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
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      throw new BadRequestException('Please enter a valid email address');
    }
    const cleanName = dto.name.trim();
    if (cleanName.length < 2 || !/[\p{L}]/u.test(cleanName)) {
      throw new BadRequestException('Full name must be at least 2 readable characters');
    }
    if (dto.password.length < 6) {
      throw new BadRequestException('Password must be at least 6 characters long');
    }
    const existing = await this.userModel.findOne({ email: normalizedEmail }).exec();
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.userModel.create({
      email: normalizedEmail,
      name: cleanName,
      passwordHash,
      role: this.isConfiguredAdminEmail(normalizedEmail) ? 'admin' : 'founder',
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
    // Google accounts have no usable password. Older ones were hashed from guessable values
    // (the Google id or a "google_<email>" placeholder), so password login is refused outright.
    if (user.authProvider === 'google') {
      throw new UnauthorizedException(
        'This account uses Google sign-in. Continue with Google instead.',
      );
    }

    const passwordMatches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (this.isConfiguredAdminEmail(normalizedEmail) && user.role !== 'admin') {
      user.role = 'admin';
      await user.save();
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

  private async verifyGoogleIdToken(idToken: unknown): Promise<VerifiedGoogleIdentity> {
    if (typeof idToken !== 'string' || !idToken.trim()) {
      throw new UnauthorizedException('Google sign-in requires a Google ID token');
    }
    const clientId = (this.configService.get<string>('GOOGLE_CLIENT_ID', '') || '').trim();
    if (!clientId) {
      // Without a client id the audience cannot be checked, so tokens minted for any other
      // Google app would be accepted. Refuse instead of failing open.
      throw new ServiceUnavailableException('Google sign-in is not configured on this server');
    }
    let payload: any;
    try {
      const res = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`,
        { signal: AbortSignal.timeout(10_000) },
      );
      if (!res.ok) {
        throw new UnauthorizedException('Invalid Google ID token');
      }
      payload = await res.json();
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Could not verify Google ID token');
    }
    return validateGoogleIdTokenClaims(payload, clientId);
  }

  /** Comma-separated `ADMIN_EMAILS` env var lets designated emails receive admin role automatically on login/register. */
  private isConfiguredAdminEmail(email: string): boolean {
    const raw = this.configService.get<string>('ADMIN_EMAILS', '') || '';
    if (!raw.trim()) return false;
    const target = email.toLowerCase().trim();
    return raw
      .split(',')
      .map((s) => s.toLowerCase().trim())
      .filter(Boolean)
      .includes(target);
  }

  /** A bcrypt hash of 256 random bits: valid shape, but no one can know the password. */
  private async unusablePasswordHash(): Promise<string> {
    return bcrypt.hash(randomBytes(32).toString('hex'), 10);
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
