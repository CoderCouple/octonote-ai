import { Global, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ChangeEventsService } from "../common/change-events.service";
import { LiveEventsService } from "../common/live-events.service";
import { EmailService } from "../common/email.service";
import { PermissionsService } from "../common/permissions.service";
import { ActivityService } from "../common/activity.service";
import { AdminAuditService } from "../common/admin-audit.service";
import { POSTHOG_CONFIG, postHogConfigFromEnv, ProductAnalytics } from "../common/product-analytics.service";
import { BILLING_ENFORCED, PlanLimitsService } from "../common/plan-limits.service";
import { DatabaseModule } from "../db/database.module";
import { CanvasesRepository } from "../db/repository/canvases.repository";
import { DecksRepository } from "../db/repository/decks.repository";
import { HistoryRepository } from "../db/repository/history.repository";
import { RevisionSnapshotsService } from "../common/revision-snapshots.service";
import { CliTokensRepository } from "../db/repository/cli-tokens.repository";
import { OAuthRepository } from "../db/repository/oauth.repository";
import { ChangeEventsRepository } from "../db/repository/change-events.repository";
import { ProjectsRepository } from "../db/repository/projects.repository";
import { FoldersRepository } from "../db/repository/folders.repository";
import { PagesRepository } from "../db/repository/pages.repository";
import { StacksRepository } from "../db/repository/stacks.repository";
import { SharingRepository } from "../db/repository/sharing.repository";
import { StudioRepository } from "../db/repository/studio.repository";
import { UserPreferencesRepository } from "../db/repository/user-preferences.repository";
import { UsersRepository } from "../db/repository/users.repository";
import { ViewsRepository } from "../db/repository/views.repository";
import { WorkspaceMembersRepository } from "../db/repository/workspace-members.repository";
import { WorkspacesRepository } from "../db/repository/workspaces.repository";
import { CliTokensService } from "../service/cli-tokens.service";
import { SupportAccessService } from "../service/support-access.service";
import { OAuthService } from "../service/oauth.service";
import { ProjectPlacement } from "../service/lib/project-placement";
import { WorkspacesService } from "../service/workspaces.service";

const providers = [
  CanvasesRepository,
  DecksRepository,
  HistoryRepository,
  ChangeEventsRepository,
  CliTokensRepository,
  OAuthRepository,
  ProjectsRepository,
  FoldersRepository,
  PagesRepository,
  StacksRepository,
  SharingRepository,
  StudioRepository,
  UserPreferencesRepository,
  UsersRepository,
  ViewsRepository,
  WorkspaceMembersRepository,
  WorkspacesRepository,
  ChangeEventsService,
  LiveEventsService,
  // Version history snapshots, taken on content saves.
  RevisionSnapshotsService,
  // Verifies `ont_…` bearer tokens for the auth guards.
  CliTokensService,
  SupportAccessService,
  OAuthService,
  EmailService,
  PermissionsService,
  PlanLimitsService,
  ActivityService,
  AdminAuditService,
  // PostHog, from the API; off without POSTHOG_KEY.
  ProductAnalytics,
  { provide: POSTHOG_CONFIG, useFactory: postHogConfigFromEnv },
  // Free-plan limits apply only once payments are set up (see PlanLimitsService).
  { provide: BILLING_ENFORCED, useFactory: () => Boolean(process.env.STRIPE_SECRET_KEY) },
  ProjectPlacement,
  WorkspacesService,
];

/**
 * Repositories and cross-cutting services, global so feature modules only
 * declare their own controller + service and never import each other.
 */
@Global()
@Module({
  imports: [DatabaseModule, AuthModule],
  providers,
  exports: [...providers, AuthModule],
})
export class CoreModule {}
