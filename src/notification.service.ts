import {
  Injectable,
  Logger,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as admin from 'firebase-admin';
import { FirebaseService } from './firebase.service';
import { DatabaseService } from './database.service';
import { SendNotificationDto, CreateReminderDto } from './notification.dto';

interface ReminderRow {
  id: number;
  userId: string;
  appId: string;
  appTitle: string;
  token: string;
  time: Date;
  endDate: Date | null;
}

@Injectable()
export class NotificationService {
  public cronHitCount = 0;
  private isProcessingCron = false;
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly firebaseService: FirebaseService,
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
  ) {}

  async sendPushNotification(payload: SendNotificationDto) {
    const { token, title, body, data } = payload;

    try {
      const response = await this.firebaseService.getMessaging().send({
        token,
        notification: { title, body },
        data: data || {},
      });
      this.logger.log(`Successfully sent message: ${response}`);
      return { success: true, messageId: response };
    } catch (error: unknown) {
      const err = error as { codePrefix?: string; code?: string; message?: string };
      if (
        err?.code === 'messaging/registration-token-not-registered' ||
        err?.code === 'messaging/invalid-registration-token'
      ) {
        this.logger.warn(`Invalid/unregistered FCM token: ${err.code}`);
        return { success: false, error: 'invalid_token' };
      }

      this.logger.error(`Error sending push notification: ${err?.message}`);
      return { success: false, error: err?.message ?? 'unknown_error' };
    }
  }

  async createOrUpdateReminder(dto: CreateReminderDto) {
    this.logger.log(
      `createOrUpdateReminder for userId=${dto.userId}, appId=${dto.appId}`,
    );
    try {
      const result = await this.databaseService.query(
        `
        INSERT INTO reminders ("userId", "appId", "appTitle", token, "time", "endDate")
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT ("userId", "appId")
        DO UPDATE SET
          "appTitle" = EXCLUDED."appTitle",
          token = EXCLUDED.token,
          "time" = EXCLUDED."time",
          "endDate" = EXCLUDED."endDate"
        RETURNING id
        `,
        [
          dto.userId,
          dto.appId,
          dto.appTitle,
          dto.token,
          dto.time,
          dto.endDate,
        ],
      );

      return { success: true, id: result.rows[0]?.id };
    } catch (error: unknown) {
      const err = error as { message?: string };
      this.logger.error(`Error in createOrUpdateReminder: ${err?.message}`);
      throw new InternalServerErrorException(err?.message);
    }
  }

  async deleteReminder(userId: string, appId: string) {
    try {
      await this.databaseService.query(
        'DELETE FROM reminders WHERE "userId" = $1 AND "appId" = $2',
        [userId, appId],
      );
      return {
        success: true,
        message: `Reminder for user ${userId} and app ${appId} deleted`,
      };
    } catch (error: unknown) {
      const err = error as { message?: string };
      this.logger.error(`Error in deleteReminder: ${err?.message}`);
      throw new InternalServerErrorException(err?.message);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleScheduledCron() {
    this.cronHitCount++;
    await this.processDueReminders();
  }

  async processDueReminders() {
    if (this.isProcessingCron) {
      this.logger.warn('Skipping cron run: previous run still in progress');
      return;
    }

    this.isProcessingCron = true;
    this.logger.log('Running daily notification check...');

    try {
      await this.databaseService.query(
        `DELETE FROM reminders WHERE "endDate" IS NOT NULL AND "endDate" <= (NOW() AT TIME ZONE 'UTC')`,
      );

      const res = await this.databaseService.query(
        `SELECT * FROM reminders WHERE time <= (NOW() AT TIME ZONE 'UTC')`,
      );
      const reminders = res.rows as ReminderRow[];

      if (reminders.length === 0) {
        this.logger.log('No due reminders found.');
        return;
      }

      for (const reminder of reminders) {
        const { id, token, appId, appTitle, userId } = reminder;
        const title = appTitle
          ? `Time to test ${appTitle}!`
          : 'Daily Testing Reminder!';
        const body = 'Keep your streak alive by testing today.';
        const dataPayload = {
          type: 'reminder',
          ...(appId && { appId }),
        };

        try {
          const sendResult = await this.sendPushNotification({
            token,
            title,
            body,
            data: dataPayload,
          });

          if (!sendResult.success && sendResult.error === 'invalid_token') {
            await this.databaseService.query(
              'DELETE FROM reminders WHERE id = $1',
              [id],
            );
            this.logger.warn(
              `Removed reminder ${id} due to invalid FCM token`,
            );
            continue;
          }

          await this.databaseService.query(
            `INSERT INTO notifications (title, message, type, "isRead", "createdAt", "userId", data)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              title,
              body,
              'reminder',
              false,
              new Date(),
              userId || null,
              JSON.stringify(dataPayload),
            ],
          );

          await this.firebaseService
            .getFirestore()
            .collection('notifications')
            .add({
              title,
              message: body,
              type: 'reminder',
              isRead: false,
              createdAt: admin.firestore.FieldValue.serverTimestamp(),
              userId: userId || null,
              appId: appId || null,
              appTitle: appTitle || null,
              data: dataPayload,
            });
        } catch (error) {
          this.logger.error(
            `Failed to process reminder ${id}`,
            error as Error,
          );
        }

        const rawMinutes = Number(
          this.configService.get<string>('REMINDER_INTERVAL_MINUTES') ?? '1440',
        );
        const intervalMinutes =
          Number.isFinite(rawMinutes) && rawMinutes > 0
            ? Math.floor(rawMinutes)
            : 1440;

        if (intervalMinutes >= 1440) {
          await this.databaseService.query(
            `UPDATE reminders SET time = ((NOW() AT TIME ZONE 'UTC')::date + INTERVAL '1 day' + ("time"::time)) WHERE id = $1`,
            [id],
          );
        } else {
          await this.databaseService.query(
            `UPDATE reminders SET time = (NOW() AT TIME ZONE 'UTC') + ($1 * INTERVAL '1 minute') WHERE id = $2`,
            [intervalMinutes, id],
          );
        }
      }
    } catch (error) {
      this.logger.error('Error in cron job', error as Error);
    } finally {
      this.isProcessingCron = false;
    }
  }
}
