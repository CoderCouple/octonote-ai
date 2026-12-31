import { AnalyticsController } from "../api/v1/controller/analytics.controller";
import { AnalyticsService } from "../service/analytics.service";
import { Module } from "@nestjs/common";
import Stripe from "stripe";
import {
  BillingController,
  BillingWebhookController,
} from "../api/v1/controller/billing.controller";
import { BILLING_CONFIG, BillingService, STRIPE_CLIENT } from "../service/billing.service";
import { FiguresController } from "../api/v1/controller/figures.controller";
import { AiController } from "../api/v1/controller/ai.controller";
import { AiKeyController } from "../api/v1/controller/ai-key.controller";
import { ChatController } from "../api/v1/controller/chat.controller";
import { LiveController } from "../api/v1/controller/live.controller";
import { HistoryController } from "../api/v1/controller/history.controller";
import { HistoryService } from "../service/history.service";
import { TerminalController } from "../api/v1/controller/terminal.controller";
import { TerminalRelayService } from "../service/terminal/terminal-relay.service";
import { CollectionsController } from "../api/v1/controller/collections.controller";
import { StudioController } from "../api/v1/controller/studio.controller";
import { ExtensionConnectController } from "../api/v1/controller/extension-connect.controller";
import { ExtensionItemsController } from "../api/v1/controller/extension-items.controller";
import { AiVideosController, VideosController } from "../api/v1/controller/videos.controller";
import { VideosService } from "../service/videos.service";
import { AiKeysService } from "../service/ai-keys.service";
import { ChatService } from "../service/chat.service";
import { CollectionsService } from "../service/collections.service";
import { StudioService } from "../service/studio.service";
import { ExtensionConnectService } from "../service/extension-connect.service";
import { ExtensionItemsService } from "../service/extension-items.service";
import { ComposeAiService } from "../service/compose-ai.service";
import { FiguresService } from "../service/figures.service";
import { VotesService } from "../service/votes.service";
import { CanvasesController } from "../api/v1/controller/canvases.controller";
import { DecksController } from "../api/v1/controller/decks.controller";
import { CliTokensController } from "../api/v1/controller/cli-tokens.controller";
import { OAuthController } from "../api/v1/controller/oauth.controller";
import { McpController } from "../api/v1/controller/mcp.controller";
import { McpToolsService } from "../service/mcp-tools.service";
import { NoteCommentsService } from "../service/note-comments.service";
import { NoteMarkdownController } from "../api/v1/controller/note-markdown.controller";
import { NoteMarkdownService } from "../service/note-markdown.service";
import { AdminController } from "../api/v1/controller/admin.controller";
import { AdminFeedbackController, FeedbackController } from "../api/v1/controller/feedback.controller";
import { FeedbackService } from "../service/feedback.service";
import {
  AdminSupportController,
  SupportAccessController,
  SupportSessionController,
} from "../api/v1/controller/support-access.controller";
import { SupportViewInterceptor } from "../common/interceptor/support-view.interceptor";
import { RequestOriginInterceptor } from "../common/request-origin";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AdminMetricsController } from "../api/v1/controller/admin-metrics.controller";
import { AdminCrmController, CrmInboundController } from "../api/v1/controller/admin-crm.controller";
import { AdminPartnersController } from "../api/v1/controller/admin-partners.controller";
import { AdminPromoController } from "../api/v1/controller/admin-promo.controller";
import { AdminGuard } from "../auth/admin.guard";
import { AdminService } from "../service/admin.service";
import { AdminEngagementService } from "../service/admin-engagement.service";
import { AdminMetricsService } from "../service/admin-metrics.service";
import { AdminExploreService } from "../service/admin-explore.service";
import { AdminTrafficService } from "../service/admin-traffic.service";
import { CRM_MAILER, ResendCrmMailer } from "../common/crm-mailer";
import { AdminCrmService } from "../service/admin-crm.service";
import { PartnersService } from "../service/partners.service";
import { PromotionsService } from "../service/promotions.service";
import { CanvasDiagramService } from "../service/canvas-diagram.service";
import { ChangeEventsController } from "../api/v1/controller/change-events.controller";
import { ProjectsController } from "../api/v1/controller/projects.controller";
import { FoldersController } from "../api/v1/controller/folders.controller";
import { PagesController } from "../api/v1/controller/pages.controller";
import { StacksController } from "../api/v1/controller/stacks.controller";
import { PublicController } from "../api/v1/controller/public.controller";
import { SharingController } from "../api/v1/controller/sharing.controller";
import { WorkspacesController } from "../api/v1/controller/workspaces.controller";
import { CanvasesService } from "../service/canvases.service";
import { DecksService } from "../service/decks.service";
import { ChangeEventsReaderService } from "../service/change-events-reader.service";
import { ProjectsService } from "../service/projects.service";
import { FoldersService } from "../service/folders.service";
import { PagesService } from "../service/pages.service";
import { StacksService } from "../service/stacks.service";
import { PublicService } from "../service/public.service";
import { SharesService } from "../service/shares.service";
import { SharingSettingsService } from "../service/sharing-settings.service";

/** Notes, canvases, stacks, projects, sharing/publishing, workspaces, audit. */
@Module({
  controllers: [
    WorkspacesController,
    FeedbackController,
    AiController,
    AiKeyController,
    ChatController,
    LiveController,
    HistoryController,
    TerminalController,
    CollectionsController,
    StudioController,
    ExtensionConnectController,
    ExtensionItemsController,
    AiVideosController,
    VideosController,
    AdminFeedbackController,
    ProjectsController,
    FoldersController,
    StacksController,
    PagesController,
    CanvasesController,
    DecksController,
    SharingController,
    PublicController,
    ChangeEventsController,
    AnalyticsController,
    BillingController,
    BillingWebhookController,
    FiguresController,
    CliTokensController,
    OAuthController,
    McpController,
    NoteMarkdownController,
    AdminPromoController,
    AdminPartnersController,
    AdminCrmController,
    CrmInboundController,
    AdminMetricsController,
    AdminController,
    SupportAccessController,
    SupportSessionController,
    AdminSupportController,
  ],
  providers: [
    FeedbackService,
    TerminalRelayService,
    ProjectsService,
    FoldersService,
    StacksService,
    PagesService,
    AiKeysService,
    ComposeAiService,
    ChatService,
    CollectionsService,
    StudioService,
    ExtensionConnectService,
    ExtensionItemsService,
    VideosService,
    CanvasesService,
    DecksService,
    HistoryService,
    SharesService,
    SharingSettingsService,
    PublicService,
    ChangeEventsReaderService,
    AnalyticsService,
    BillingService,
    FiguresService,
    VotesService,
    NoteMarkdownService,
    CanvasDiagramService,
    McpToolsService,
    NoteCommentsService,
    PromotionsService,
    PartnersService,
    AdminCrmService,
    AdminMetricsService,
    AdminEngagementService,
    AdminTrafficService,
    AdminExploreService,
    AdminService,
    AdminGuard,
    { provide: APP_INTERCEPTOR, useClass: RequestOriginInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SupportViewInterceptor },
    { provide: CRM_MAILER, useFactory: () => new ResendCrmMailer() },
    {
      provide: STRIPE_CLIENT,
      useFactory: () =>
        process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null,
    },
    {
      provide: BILLING_CONFIG,
      useFactory: () => ({
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
        prices: {
          month: process.env.STRIPE_PRICE_PRO_MONTH,
          year: process.env.STRIPE_PRICE_PRO_YEAR,
        },
      }),
    },
  ],
  exports: [PartnersService],
})
export class FeaturesModule {}
