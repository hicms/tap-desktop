import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Card} from '@astryxdesign/core/Card';
import {Overlay} from '@astryxdesign/core/Overlay';
import {Text} from '@astryxdesign/core/Text';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useTheme} from '@astryxdesign/core/theme';
import type {Region} from '../../types';
import {useNotify} from '../../lib/notice';
import {loadImageSource, type LoadedImage, errMsg} from '../../lib/image-utils';
import {drawOriginal, drawOverlay, type ViewMode} from '../../lib/render-overlay';

export interface DrawnBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverlayViewerProps {
  source: Blob | string;
  width: number;
  height: number;
  regions: Region[];
  mode: ViewMode;
  zoom: number | 'fit';
  selected?: number | null;
  onSelect?: (index: number | null) => void;
  isDrawing?: boolean;
  onDraw?: (box: DrawnBox) => void;
  onFitScale?: (scale: number) => void;
  /** Pass '100%' to fill a parent that has a definite height. */
  viewportHeight?: string | number;
}

function RegionLayer(props: {
  naturalW: number;
  naturalH: number;
  displayW: number;
  regions: Region[];
  selected: number | null | undefined;
  isDrawing?: boolean;
  onSelect?: (i: number | null) => void;
  onDraw?: (b: DrawnBox) => void;
}) {
  const {naturalW, naturalH, displayW, regions, selected, isDrawing, onSelect, onDraw} = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const {token} = useTheme();
  const accent = token('--color-accent');
  const warning = token('--color-warning');
  const drag = useRef<{x0: number; y0: number; x1: number; y1: number; moved: boolean} | null>(null);
  const displayH = Math.round((displayW * naturalH) / naturalW);
  const k = displayW / naturalW;

  const redraw = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    regions.forEach((r, i) => {
      const sel = i === selected;
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeStyle = accent;
      if (sel) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.15;
        ctx.fillRect(r.x * k, r.y * k, r.w * k, r.h * k);
      }
      ctx.globalAlpha = sel ? 1 : 0.35;
      ctx.strokeRect(r.x * k, r.y * k, r.w * k, r.h * k);
    });
    ctx.globalAlpha = 1;
    const d = drag.current;
    if (d && isDrawing) {
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = warning;
      ctx.fillStyle = warning;
      const x = Math.min(d.x0, d.x1) * k;
      const y = Math.min(d.y0, d.y1) * k;
      const w = Math.abs(d.x1 - d.x0) * k;
      const h = Math.abs(d.y1 - d.y0) * k;
      ctx.globalAlpha = 0.15;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
  }, [regions, selected, k, isDrawing, accent, warning]);

  useLayoutEffect(redraw, [redraw, displayW, displayH]);

  const toNatural = (e: React.PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(naturalW, ((e.clientX - rect.left) / rect.width) * naturalW)),
      y: Math.max(0, Math.min(naturalH, ((e.clientY - rect.top) / rect.height) * naturalH)),
    };
  };

  return (
    <canvas
      ref={ref}
      width={displayW}
      height={displayH}
      // Overlay pads its content by --spacing-3; the negative margin puts the canvas back exactly over the image.
      style={{display: 'block', flexShrink: 0, maxWidth: 'none', margin: 'calc(var(--spacing-3) * -1)', cursor: isDrawing ? 'crosshair' : 'pointer', touchAction: 'none'}}
      onPointerDown={(e) => {
        const p = toNatural(e);
        drag.current = {x0: p.x, y0: p.y, x1: p.x, y1: p.y, moved: false};
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const p = toNatural(e);
        d.x1 = p.x;
        d.y1 = p.y;
        if (Math.hypot((d.x1 - d.x0) * k, (d.y1 - d.y0) * k) > 4) d.moved = true;
        if (isDrawing) redraw();
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (isDrawing) {
          const box = {x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0)};
          redraw();
          if (d.moved && box.w * k >= 8 && box.h * k >= 8) onDraw?.({x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h)});
          return;
        }
        if (d.moved) return;
        const p = toNatural(e);
        let hit = -1;
        let hitArea = Infinity;
        regions.forEach((r, i) => {
          if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h && r.w * r.h < hitArea) {
            hit = i;
            hitArea = r.w * r.h;
          }
        });
        onSelect?.(hit >= 0 ? hit : null);
      }}
      onPointerCancel={() => {
        drag.current = null;
        redraw();
      }}
    />
  );
}

export function OverlayViewer(props: OverlayViewerProps) {
  const {source, width: W, height: H, regions, mode, zoom, selected, onSelect, isDrawing, onDraw, onFitScale, viewportHeight = '70vh'} = props;
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const [failed, setFailed] = useState(false);
  const notify = useNotify();
  const scrollRef = useRef<HTMLElement>(null);
  const [containerW, setContainerW] = useState(0);
  const origRef = useRef<HTMLCanvasElement>(null);
  const transRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    let img: LoadedImage | null = null;
    setLoaded(null);
    setFailed(false);
    loadImageSource(source).then(
      (r) => {
        if (!alive) return r.close();
        img = r;
        setLoaded(r);
      },
      (e) => {
        if (!alive) return;
        setFailed(true);
        notify.error(`图片加载失败:${errMsg(e)}`);
      },
    );
    return () => {
      alive = false;
      img?.close();
    };
  }, [source, notify]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setContainerW(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const NW = loaded?.width ?? W;
  const NH = loaded?.height ?? H;
  const showOrig = mode !== 'translated';
  const showTrans = mode !== 'original';
  const views = (showOrig ? 1 : 0) + (showTrans ? 1 : 0);
  const gap = 12;
  const avail = Math.max(120, containerW - 24 - gap * (views - 1));
  const fitW = Math.max(60, Math.min(Math.floor(avail / views), NW));
  const viewW = zoom === 'fit' ? fitW : Math.max(40, Math.round(NW * zoom));
  const fitScale = fitW / NW;

  useEffect(() => {
    if (containerW > 0) onFitScale?.(fitScale);
  }, [fitScale, containerW, onFitScale]);

  useEffect(() => {
    if (!loaded || !showOrig || !origRef.current) return;
    drawOriginal(origRef.current, loaded.source, loaded.width, loaded.height);
  }, [loaded, showOrig]);

  useEffect(() => {
    if (!loaded || !showTrans) return;
    const t = setTimeout(() => {
      if (transRef.current) drawOverlay(transRef.current, loaded.source, loaded.width, loaded.height, regions);
    }, 60);
    return () => clearTimeout(t);
  }, [loaded, showTrans, regions]);

  const layer = (
    <RegionLayer
      naturalW={NW}
      naturalH={NH}
      displayW={viewW}
      regions={regions}
      selected={selected}
      isDrawing={isDrawing}
      onSelect={onSelect}
      onDraw={onDraw}
    />
  );
  const canvasStyle = {display: 'block', width: viewW, height: 'auto'} as const;
  const overflows = views * viewW + gap * (views - 1) + 24 > containerW;

  return (
    <Card variant="muted" padding={0} height={viewportHeight === '100%' ? '100%' : undefined}>
      <VStack ref={scrollRef} isScrollable height={viewportHeight}>
        {failed ? null : !loaded ? (
          <VStack padding={6} align="center">
            <Spinner label="加载图片" />
          </VStack>
        ) : (
          <HStack gap={3} padding={3} align="start" justify={overflows ? 'start' : 'center'}>
            {showOrig ? (
              <VStack gap={1} width={viewW}>
                {mode === 'compare' ? <Text type="supporting">原图</Text> : null}
                <Overlay isOpen scrim={false} align="start" content={showTrans ? null : layer}>
                  <canvas ref={origRef} width={NW} height={NH} style={canvasStyle} />
                </Overlay>
              </VStack>
            ) : null}
            {showTrans ? (
              <VStack gap={1} width={viewW}>
                {mode === 'compare' ? <Text type="supporting">译图</Text> : null}
                <Overlay isOpen scrim={false} align="start" content={layer}>
                  <canvas ref={transRef} width={NW} height={NH} style={canvasStyle} />
                </Overlay>
              </VStack>
            ) : null}
          </HStack>
        )}
      </VStack>
    </Card>
  );
}
