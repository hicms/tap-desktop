import {api} from '../../api';
import type {GraphicProject} from '../../types';

/** Single-image translations are stored as one-page projects whose title carries this prefix. */
export const SINGLE_PREFIX = '单图:';

export const isSingle = (p: GraphicProject) => p.title.startsWith(SINGLE_PREFIX);
export const projectTitle = (p: GraphicProject) => (isSingle(p) ? p.title.slice(SINGLE_PREFIX.length) : p.title);

export const renameProject = (p: GraphicProject, title: string) =>
  api.renameGraphic(p.id, (isSingle(p) ? SINGLE_PREFIX : '') + title).then((r) => r.item);
