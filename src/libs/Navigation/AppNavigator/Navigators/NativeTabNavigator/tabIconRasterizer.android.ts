import {isRecord} from '@libs/ObjectUtils';

import variables from '@styles/variables';

import type {NativeBottomTabIcon, NativeBottomTabNavigationOptions} from '@react-navigation/bottom-tabs/unstable';

import {NativeModules, PixelRatio} from 'react-native';

import type {NativeTabGlyphName} from './NATIVE_TAB_GLYPHS';

import NATIVE_TAB_GLYPHS from './NATIVE_TAB_GLYPHS';

type TabIconLayout = {
    /** Side of a glyph's box. */
    glyphSize: number;
    /** Side of the box that aligns a glyph with its label. */
    iconBoxSize: number;
    /** Whether the label is drawn under the glyph or beside it, as UIKit lays out a tab in landscape. */
    direction: 'stacked' | 'inline';
    /** Transparent space after the label of an inline icon. */
    trailingInset?: number;
    /**
     * Where an accessory glyph goes: beside the glyph, which widens the icon, over the glyph's bottom right corner, for a
     * bar that squeezes a wider icon into a square slot, or at the right edge of the selected pill, for a bar whose pill
     * is wider than the glyph. Defaults to beside.
     */
    accessoryPlacement?: 'beside' | 'corner' | 'pillEdge';
    /** Width of the selected pill, which an icon with its accessory at the pill's edge spans. */
    pillWidth?: number;
};

type TabIconLabel = {
    text: string;
    color: string;
    isBold: boolean;
    fontSize: number;
    gap: number;
    maxWidth: number;
};

type TabIconAccessory = {
    name: NativeTabGlyphName;
    color: string;
};

type TabIconParams = {
    name: NativeTabGlyphName;
    color: string;
    dotColor?: string;
    label?: TabIconLabel;
    accessory?: TabIconAccessory;
    reservesAccessory?: boolean;
};

type TabIconFrame = {
    canvasWidth: number;
    canvasHeight: number;
    contentLeft: number;
    contentTop: number;
    labelLeft: number;
    labelTop: number;
};

type RasterizeOptions = {
    cacheKey: string;
    canvasWidth: number;
    canvasHeight: number;
    glyphPaths: ReadonlyArray<{d: string; isEvenOdd?: boolean}>;
    glyphViewBoxSize: number;
    contentLeft: number;
    contentTop: number;
    contentSize: number;
    color: string;
    dotColor: string | null;
    dotCenterX: number;
    dotCenterY: number;
    dotRadius: number;
    dotCutoutRadius: number;
    accessoryPaths: ReadonlyArray<{d: string; isEvenOdd?: boolean}> | null;
    accessoryViewBoxSize: number;
    accessoryLeft: number;
    accessoryTop: number;
    accessorySize: number;
    accessoryColor: string | null;
    accessoryCutoutPx: number;
};

const ACCESSORY_GLYPH_SCALE = 0.5;
const MAX_CACHED_ICONS = 128;
const iconCache = new Map<string, NativeBottomTabIcon | undefined>();

function getAccessoryWidth(layout: TabIconLayout, contentSize: number, scale: number): number {
    switch (layout.accessoryPlacement ?? 'beside') {
        case 'beside':
            return variables.nativeTabIconAccessoryGap * scale + contentSize * ACCESSORY_GLYPH_SCALE;
        case 'pillEdge':
            return Math.max(0, ((layout.pillWidth ?? 0) * scale - contentSize) / 2);
        default:
            return 0;
    }
}

function getTabIconFrame(
    layout: TabIconLayout,
    contentSize: number,
    accessoryWidth: number,
    labelGap: number,
    labelWidth: number,
    labelHeight: number,
    hasLabel: boolean,
    scale: number,
): TabIconFrame {
    const boxSize = hasLabel ? Math.max(layout.glyphSize, layout.iconBoxSize) * scale : contentSize;

    if (layout.direction === 'inline') {
        const canvasHeight = Math.ceil(Math.max(boxSize, labelHeight));
        const labelLeft = boxSize + accessoryWidth + labelGap;
        return {
            canvasWidth: Math.ceil(hasLabel ? labelLeft + labelWidth + (layout.trailingInset ?? 0) * scale : boxSize + accessoryWidth),
            canvasHeight,
            contentLeft: (boxSize - contentSize) / 2,
            contentTop: (canvasHeight - contentSize) / 2,
            labelLeft,
            labelTop: (canvasHeight - labelHeight) / 2,
        };
    }

    const canvasWidth = Math.ceil(Math.max(contentSize + 2 * accessoryWidth, labelWidth));
    const labelTop = (boxSize + layout.glyphSize * scale) / 2 + labelGap;
    const contentTop = (boxSize - contentSize) / 2;
    return {
        canvasWidth,
        canvasHeight: Math.ceil(hasLabel ? Math.max(labelTop + labelHeight, contentTop + contentSize) : boxSize),
        contentLeft: (canvasWidth - contentSize) / 2,
        contentTop,
        labelLeft: (canvasWidth - labelWidth) / 2,
        labelTop,
    };
}

function invokeNativeRasterizer(options: RasterizeOptions): string | null {
    const nativeModule: unknown = NativeModules.TabIconRasterizer;
    if (!isRecord(nativeModule) || typeof nativeModule.rasterizeTabIcon !== 'function') {
        return null;
    }
    const result: unknown = nativeModule.rasterizeTabIcon.call(nativeModule, options);
    return typeof result === 'string' ? result : null;
}

function drawTabIcon(layout: TabIconLayout, params: TabIconParams, cacheKey: string): NativeBottomTabIcon | undefined {
    const {name, color, dotColor, accessory, reservesAccessory} = params;
    const scale = PixelRatio.get();
    const contentSize = layout.glyphSize * scale;
    const accessoryPlacement = layout.accessoryPlacement ?? 'beside';
    const {canvasWidth, canvasHeight, contentLeft, contentTop} = getTabIconFrame(
        layout,
        contentSize,
        accessory || reservesAccessory ? getAccessoryWidth(layout, contentSize, scale) : 0,
        0,
        0,
        0,
        false,
        scale,
    );

    const glyph = NATIVE_TAB_GLYPHS[name];
    const dotRadius = variables.nativeTabIconDotRadius * scale;
    const dotCenterX = contentLeft + contentSize - dotRadius;
    const dotCenterY = contentTop + dotRadius;
    const dotCutoutRadius = dotRadius + variables.nativeTabIconDotCutout * scale;

    let accessoryPaths: ReadonlyArray<{d: string; isEvenOdd?: boolean}> | null = null;
    let accessoryViewBoxSize = 0;
    let accessoryLeft = 0;
    let accessoryTop = 0;
    let accessorySize = 0;
    let accessoryColor: string | null = null;
    let accessoryCutoutPx = 0;

    if (accessory) {
        const accessoryGlyph = NATIVE_TAB_GLYPHS[accessory.name];
        accessoryPaths = accessoryGlyph.paths;
        accessoryViewBoxSize = accessoryGlyph.viewBoxSize;
        accessoryColor = accessory.color;
        if (accessoryPlacement === 'corner') {
            accessorySize = contentSize * ACCESSORY_GLYPH_SCALE;
            accessoryLeft = contentLeft + contentSize - accessorySize;
            accessoryTop = contentTop + contentSize - accessorySize;
            accessoryCutoutPx = variables.nativeTabIconDotCutout * scale;
        } else {
            accessorySize = accessoryPlacement === 'pillEdge' ? variables.nativeTabIconPillEdgeAccessorySize * scale : contentSize * ACCESSORY_GLYPH_SCALE;
            accessoryLeft =
                accessoryPlacement === 'pillEdge'
                    ? canvasWidth - variables.nativeTabIconPillEdgeAccessoryInset * scale - accessorySize
                    : contentLeft + contentSize + variables.nativeTabIconAccessoryGap * scale;
            accessoryTop = contentTop + (contentSize - accessorySize) / 2;
        }
    }

    const uri = invokeNativeRasterizer({
        cacheKey: `${scale}|${cacheKey}`,
        canvasWidth,
        canvasHeight,
        glyphPaths: glyph.paths,
        glyphViewBoxSize: glyph.viewBoxSize,
        contentLeft,
        contentTop,
        contentSize,
        color,
        dotColor: dotColor ?? null,
        dotCenterX,
        dotCenterY,
        dotRadius,
        dotCutoutRadius,
        accessoryPaths,
        accessoryViewBoxSize,
        accessoryLeft,
        accessoryTop,
        accessorySize,
        accessoryColor,
        accessoryCutoutPx,
    });

    if (!uri) {
        return undefined;
    }

    return {
        type: 'image',
        source: {uri, width: canvasWidth / scale, height: canvasHeight / scale, scale},
        tinted: false,
    };
}

function getTabIcon(layout: TabIconLayout, params: TabIconParams): NativeBottomTabIcon | undefined {
    const {name, color, dotColor, label, accessory, reservesAccessory} = params;
    const key = [
        layout.direction,
        name,
        color,
        dotColor,
        label?.text,
        label?.color,
        label?.isBold,
        label?.maxWidth,
        accessory?.name,
        accessory?.color,
        reservesAccessory,
        layout.accessoryPlacement,
    ].join('|');
    if (iconCache.has(key)) {
        return iconCache.get(key);
    }
    if (iconCache.size >= MAX_CACHED_ICONS) {
        iconCache.clear();
    }
    const icon = drawTabIcon(layout, params, key);
    iconCache.set(key, icon);
    return icon;
}

function getTabBarIcon(layout: TabIconLayout, getParams: (isSelected: boolean) => TabIconParams): NativeBottomTabNavigationOptions['tabBarIcon'] {
    const inactiveIcon = getTabIcon(layout, getParams(false));
    const activeIcon = getTabIcon(layout, getParams(true));
    return inactiveIcon && activeIcon ? ({focused}) => (focused ? activeIcon : inactiveIcon) : undefined;
}

export default getTabBarIcon;
export {getAccessoryWidth, getTabIcon, getTabIconFrame};
export type {TabIconLayout};
