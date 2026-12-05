import {VStack} from '@astryxdesign/core/VStack';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading} from '@astryxdesign/core/Heading';
import type {GraphicProject} from '../../types';
import {ProjectTile} from './ProjectTile';

export function RecentImages({items}: {items: GraphicProject[]}) {
  return (
    <VStack gap={3}>
      <Heading level={4}>最近图片</Heading>
      <Grid columns={{minWidth: 260}} gap={3}>
        {items.map((g) => (
          <ProjectTile key={g.id} project={g} />
        ))}
      </Grid>
    </VStack>
  );
}
