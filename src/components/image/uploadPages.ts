import {api} from '../../api';
import type {GraphicPage} from '../../types';
import {errMsg, imageFilesFrom, prepareImageFile} from '../../lib/image-utils';

const naturalSort = (a: File, b: File) => a.name.localeCompare(b.name, undefined, {numeric: true});

/** Image files only, in natural file-name order (page 2 before page 10). */
export const selectImages = (input: ArrayLike<File>) => imageFilesFrom(input).sort(naturalSort);

/** Uploads files one by one as pages of a project; returns one message per file that failed. */
export async function uploadPages(
  projectId: string,
  files: File[],
  on: {onProgress: (done: number, total: number) => void; onPage?: (page: GraphicPage) => void},
): Promise<string[]> {
  const problems: string[] = [];
  for (let i = 0; i < files.length; i++) {
    on.onProgress(i, files.length);
    try {
      const prepared = await prepareImageFile(files[i]);
      const {page} = await api.addGraphicPage(projectId, prepared.blob, prepared.width, prepared.height);
      on.onPage?.(page);
    } catch (e) {
      problems.push(`${files[i].name}:${errMsg(e)}`);
    }
  }
  return problems;
}
