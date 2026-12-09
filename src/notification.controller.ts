import {
  Controller,
  Post,
  Body,
  Get,
  Delete,
  Param,
  Headers,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationService } from './notification.service';
import { SendNotificationDto, CreateReminderDto } from './notification.dto';

@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly configService: ConfigService,
  ) {}

  @Post('send')
  async send(@Body() sendNotificationDto: SendNotificationDto) {
    return await this.notificationService.sendPushNotification(
      sendNotificationDto,
    );
  }

  @Post('reminder')
  async createOrUpdateReminder(@Body() createReminderDto: CreateReminderDto) {
    return await this.notificationService.createOrUpdateReminder(
      createReminderDto,
    );
  }

  @Delete('reminder/:userId/:appId')
  async deleteReminder(
    @Param('userId') userId: string,
    @Param('appId') appId: string,
  ) {
    return await this.notificationService.deleteReminder(userId, appId);
  }

  @Get('cron')
  async triggerCron(@Headers('authorization') authHeader?: string) {
    const cronSecret = this.configService.get<string>('CRON_SECRET');
    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
      throw new UnauthorizedException('Invalid cron secret');
    }

    this.notificationService.cronHitCount++;
    await this.notificationService.processDueReminders();
    return { success: true, message: 'Cron job executed successfully' };
  }

  @Get('status')
  getStatus() {
    return {
      status: 'online',
      cronRunCount: this.notificationService.cronHitCount,
    };
  }
}
