import {useNavigate} from 'react-router-dom';
import {Card} from '@astryxdesign/core/Card';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {Link} from '@astryxdesign/core/Link';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import {MoreMenu} from '@astryxdesign/core/MoreMenu';
import type {DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import type {GraphicProject} from '../../types';
import {formatTime} from '../../lib/image-utils';
import {projectTitle} from './project';

export function ProjectTile({project, menu}: {project: GraphicProject; menu?: DropdownMenuOption[]}) {
  const navigate = useNavigate();
  const href = `/graphic/${project.id}`;
  const title = projectTitle(project);
  return (
    <Card padding={3}>
      <HStack gap={3} align="center">
        <Thumbnail src={project.coverUrl ?? undefined} alt={`打开 ${title}`} onClick={() => navigate(href)} />
        <StackItem size="fill">
          <VStack gap={0.5}>
            <Link href={href} color="primary" weight="semibold" maxLines={1}>
              {title}
            </Link>
            <Text type="supporting" color="secondary" maxLines={1}>
              {project.pageCount} 页 · {formatTime(project.updatedAt)}
            </Text>
          </VStack>
        </StackItem>
        {menu ? <MoreMenu label="项目操作" size="sm" alignment="end" items={menu} /> : null}
      </HStack>
    </Card>
  );
}
