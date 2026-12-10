import { CleanUpMedia } from './cleanup.ts';
import { MediaImports } from './imports.ts';
import { InspectMedia } from './inspection.ts';
import {
  CompleteUpload,
  CreateUpload,
  DeleteMedia,
  GetMedia,
  ListMedia,
  UpdateMedia,
} from './library.ts';
import { MediaAccess } from './media-access.ts';
import type { MediaDependencies } from './ports.ts';

export interface MediaUseCases {
  readonly createUpload: CreateUpload;
  readonly completeUpload: CompleteUpload;
  readonly listMedia: ListMedia;
  readonly getMedia: GetMedia;
  readonly updateMedia: UpdateMedia;
  readonly deleteMedia: DeleteMedia;
  readonly inspectMedia: InspectMedia;
  readonly cleanUpMedia: CleanUpMedia;
  /** For other modules: the images they may show. */
  readonly access: MediaAccess;
  /** For imports: images from bytes. */
  readonly imports: MediaImports;
}

export function createMediaUseCases(deps: MediaDependencies): MediaUseCases {
  return {
    createUpload: new CreateUpload(deps),
    completeUpload: new CompleteUpload(deps),
    listMedia: new ListMedia(deps),
    getMedia: new GetMedia(deps),
    updateMedia: new UpdateMedia(deps),
    deleteMedia: new DeleteMedia(deps),
    inspectMedia: new InspectMedia(deps),
    cleanUpMedia: new CleanUpMedia(deps),
    access: new MediaAccess(deps),
    imports: new MediaImports(deps),
  };
}
