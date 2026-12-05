import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  EmailNotificationLog,
  EmailNotificationLogDocument,
  OnboardingSurvey,
  OnboardingSurveyDocument,
  User,
  UserDocument,
} from '../../schemas';

@Injectable()
export class DropoffEmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DropoffEmailService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly configService: ConfigService,
    @InjectModel(OnboardingSurvey.name)
    private readonly surveyModel: Model<OnboardingSurveyDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(EmailNotificationLog.name)
    private readonly emailLogModel: Model<EmailNotificationLogDocument>,
  ) {}

  onModuleInit() {
    // Automated background cron check every 60 seconds for users who stopped mid-process
    this.timer = setInterval(() => {
      this.scanAndSendDropoffEmails(false).catch((err) =>
        this.logger.warn(`Drop-off email cron error: ${err}`),
      );
    }, 60_000);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  async getJourneyTrackerDashboard() {
    const [surveys, emailLogs] = await Promise.all([
      this.surveyModel.find().sort({ updatedAt: -1 }).limit(50).exec(),
      this.emailLogModel.find().sort({ createdAt: -1 }).limit(50).exec(),
    ]);

    const userIds = surveys.map((s) => s.userId);
    const users = await this.userModel.find({ _id: { $in: userIds } }).exec();
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    const trackedUsers = surveys.map((s) => {
      const u = userMap.get(s.userId.toString());
      const inactiveMinutes = Math.round(
        (Date.now() - new Date(s.lastActiveAt).getTime()) / 60_000,
      );
      return {
        surveyId: s._id,
        userId: s.userId,
        email: u?.email || 'unknown',
        name: u?.name || 'Founder',
        status: s.status,
        currentQuestionId: s.currentQuestionId,
        completionPercentage: s.completionPercentage,
        isMinimizedToCorner: s.isMinimizedToCorner,
        answersCount: s.answers.length,
        lastActiveAt: s.lastActiveAt,
        inactiveMinutes,
        dropOffEmailStatus: s.dropOffEmailStatus,
        lastReminderSentAt: s.lastReminderSentAt || null,
      };
    });

    return {
      trackedUsers,
      emailLogs,
    };
  }

  async scanAndSendDropoffEmails(forceImmediateForAllInProgress = false) {
    const thresholdMinutes = Number(
      this.configService.get<string>('DROP_OFF_THRESHOLD_MINUTES', '15'),
    );
    const cutoffDate = new Date(Date.now() - thresholdMinutes * 60_000);

    const query: any = {
      status: 'in_progress',
      dropOffEmailStatus: 'none',
    };
    if (!forceImmediateForAllInProgress) {
      query.lastActiveAt = { $lte: cutoffDate };
    }

    const stalledSurveys = await this.surveyModel.find(query).exec();
    const dispatched: EmailNotificationLogDocument[] = [];

    for (const survey of stalledSurveys) {
      const user = await this.userModel.findById(survey.userId).exec();
      if (!user) continue;

      const frontendUrl = this.configService.get<string>(
        'FRONTEND_URL',
        'http://localhost:3000',
      );
      const resumeUrl = `${frontendUrl}/dashboard?resumeSurvey=true`;
      const stepLabel = survey.currentQuestionId.replace(/_/g, ' ');
      const subject = `Continue validating your idea — you're ${survey.completionPercentage}% through setup`;
      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px; border: 1px solid #e2e8f0; border-radius: 16px; background: #ffffff; color: #0f172a;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 0 0 14px; border-collapse: collapse;">
            <tr>
              <td style="vertical-align: middle; padding-right: 8px;">
                <svg width="24" height="24" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M48.6 4 L15.5 27 L33 39.9 L22.9 63.3 Z" fill="#6462F3" />
                  <path d="M15.5 27 L22.9 63.3 L4 73 Z" fill="#5745FB" />
                  <path d="M22.9 68.9 L5.4 77.6 L48.6 96 Z" fill="#5445FA" />
                  <path d="M77.1 68.9 L94.6 77.6 L51.4 96 Z" fill="#5445FA" />
                  <path d="M51.4 4 L84.5 27 L67.1 40.3 Z" fill="#15B881" />
                  <path d="M88.6 43 L96 73 L77.1 63.3 L75 58.5 Z" fill="#16B781" />
                  <path d="M36.7 50.5 L50.5 77.6 L31.4 61.5 Z" fill="#706CF6" />
                  <path d="M36.7 50.5 L49.8 60.6 L94.6 26.5 L50.5 77.6 Z" fill="#4736EE" />
                </svg>
              </td>
              <td style="vertical-align: middle; font-size: 14px; letter-spacing: -0.025em; line-height: 1;">
                <strong style="font-weight: 700; color: #0f172a;">Idea</strong><span style="font-weight: 400; color: #334155;">Evidence</span>
                <span style="font-size: 13px; color: #64748b; font-weight: 400;"> · Personalized Validation Roadmap</span>
              </td>
            </tr>
          </table>
          <h2 style="font-size: 20px; font-weight: 700; margin: 0 0 12px;">Hi ${user.name}, pick up right where you left off</h2>
          <p style="font-size: 14px; line-height: 1.6; color: #334155;">
            You completed <strong>${survey.completionPercentage}%</strong> of your quick idea clarification survey${survey.initialChatPrompt ? ` for <em>"${survey.initialChatPrompt}"</em>` : ''} and paused on step: <strong>${stepLabel}</strong>.
          </p>
          <div style="background: #f1f5f9; border-radius: 999px; height: 10px; width: 100%; margin: 20px 0; overflow: hidden;">
            <div style="background: #22c55e; height: 100%; width: ${survey.completionPercentage}%;"></div>
          </div>
          <p style="font-size: 14px; line-height: 1.6; color: #334155;">
            Finish the remaining questions (takes less than 60 seconds) to unlock your free validation phases, prioritized hypotheses, and first customer experiment.
          </p>
          <a href="${resumeUrl}" style="display: inline-block; margin-top: 16px; padding: 12px 24px; background: #0f172a; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 10px;">
            Resume From Step ${survey.currentStepIndex} →
          </a>
        </div>
      `.trim();

      const deliveryResult = await this.dispatchEmailViaProvider({
        toEmail: user.email,
        toName: user.name,
        subject,
        htmlBody,
      });

      const logDoc = await this.emailLogModel.create({
        userId: user._id,
        recipientEmail: user.email,
        recipientName: user.name,
        subject,
        stoppedAtStep: survey.currentQuestionId,
        completionPercentage: survey.completionPercentage,
        resumeUrl,
        provider: deliveryResult.provider,
        deliveryStatus: deliveryResult.status,
        htmlPreview: htmlBody,
      });

      survey.dropOffEmailStatus = 'reminder_1_sent';
      survey.lastReminderSentAt = new Date();
      await survey.save();

      dispatched.push(logDoc);
    }

    return {
      scannedCount: stalledSurveys.length,
      dispatchedCount: dispatched.length,
      dispatched,
    };
  }

  private async dispatchEmailViaProvider(params: {
    toEmail: string;
    toName: string;
    subject: string;
    htmlBody: string;
  }): Promise<{
    provider: 'resend' | 'sendgrid' | 'local_outbox';
    status: 'sent' | 'logged_locally' | 'failed';
  }> {
    const resendKey = this.configService.get<string>('RESEND_API_KEY', '').trim();
    const sendgridKey = this.configService
      .get<string>('SENDGRID_API_KEY', '')
      .trim();
    const fromEmail = this.configService.get<string>(
      'EMAIL_FROM',
      'coach@ideaevidence.io',
    );

    if (resendKey) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [params.toEmail],
            subject: params.subject,
            html: params.htmlBody,
          }),
        });
        return {
          provider: 'resend',
          status: res.ok ? 'sent' : 'failed',
        };
      } catch {
        return { provider: 'resend', status: 'failed' };
      }
    }

    if (sendgridKey) {
      try {
        const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sendgridKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: params.toEmail, name: params.toName }] }],
            from: { email: fromEmail, name: 'IdeaEvidence Coach' },
            subject: params.subject,
            content: [{ type: 'text/html', value: params.htmlBody }],
          }),
        });
        return {
          provider: 'sendgrid',
          status: res.ok ? 'sent' : 'failed',
        };
      } catch {
        return { provider: 'sendgrid', status: 'failed' };
      }
    }

    this.logger.log(
      `[Drop-Off Email Logged to Outbox] To: ${params.toEmail} | Subject: ${params.subject}`,
    );
    return {
      provider: 'local_outbox',
      status: 'logged_locally',
    };
  }
}
