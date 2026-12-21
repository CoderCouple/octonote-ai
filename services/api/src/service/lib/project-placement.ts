import { Injectable } from "@nestjs/common";
import { BadRequest } from "../../common/error/error-factory";
import { PermissionsService } from "../../common/permissions.service";

/** Guards putting an item into a project: same workspace + edit access on the project. */
@Injectable()
export class ProjectPlacement {
  constructor(private readonly permissions: PermissionsService) {}

  async assertCanPlaceIn(
    projectId: string,
    workspaceId: string,
    actorUserId: string,
  ): Promise<void> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "project", id: projectId },
      "edit",
    );
    if (access.workspaceId !== workspaceId) {
      throw BadRequest("That project belongs to a different workspace.");
    }
  }
}
