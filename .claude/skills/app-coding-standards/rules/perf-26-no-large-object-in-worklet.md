---
ruleId: PERF-26
title: Don't capture large objects inside worklets
---

## [PERF-26] Don't capture large objects inside worklets

### Reasoning

The React Native Worklets Babel plugin always captures the whole referenced identifier, not just the property read on it. Reading `styles.pt3`, `StyleUtils.searchHeaderDefaultOffset`, `theme.success`, `CONST.ANIMATED_TRANSITION`, `variables.rhpOverlayOpacity`, or `spacing.ph2.paddingHorizontal` inside a worklet puts the entire object into `__closure`:

- `CONST` holds 11,000+ keys, 1,500+ nested objects, 120+ RegExps, and 36 functions.
- `styles` (`useThemeStyles()`) holds 5,300+ keys, 1,500+ nested objects, and 78 functions.
- `StyleUtils` (`useStyleUtils()`) holds ~160 functions plus any nested worklets attached to it.
- `variables`, `spacing`, and `theme` each hold hundreds of keys.

On native platforms, plain objects in a worklet's `__closure` are cloned as non-retaining serializables (`shouldPersistRemote = false`), so the UI thread allocates and rebuilds every key on every worklet instance mount (or hook dependency change). Objects that contain non-worklet JS functions (`CONST`, `styles`, `StyleUtils`) are also only weakly cached on the JS side, so GC drops their serialization cache and forces full JS-side re-traversal as well. On a mid-range phone, mounting a screen with several inputs or animated views can stall the UI thread for tens to hundreds of milliseconds.

Extract only the primitive values or small style objects the worklet needs before the worklet, or move shared worklet helpers out of `styles` / `StyleUtils` into standalone module-scope `'worklet'` functions.

### Incorrect

```tsx
// BAD: captures the entire 5,300-key styles object on every mount
function FloatingMessageCounter() {
    const styles = useThemeStyles();
    const translateY = useSharedValue(-40);

    const wrapperStyle = useAnimatedStyle(() => ({
        ...styles.floatingMessageCounterWrapper,
        transform: [{translateY: translateY.get()}],
    }));

    return <Animated.View style={wrapperStyle} />;
}
```

```tsx
// BAD: captures the entire 11,000-key CONST object for a single number
function ReceiptScanningLine({displayHeight}: Props) {
    const progress = useSharedValue(0);

    const animatedStyle = useAnimatedStyle(() => ({
        top: progress.get() * (displayHeight - CONST.RECEIPT.TRANSLATION_SCAN_LINE_HEIGHT),
    }));
}
```

```tsx
// BAD: captures the entire StyleUtils object to call one worklet helper or read one number
const animatedStyle = useAnimatedStyle(() => StyleUtils.getCropViewStyle('border', {cropX: cropX.get()}));
```

### Correct

```tsx
// GOOD: compose static styles in JSX so the worklet captures only the SharedValue
function FloatingMessageCounter() {
    const styles = useThemeStyles();
    const translateY = useSharedValue(-40);

    const wrapperStyle = useAnimatedStyle(() => ({
        transform: [{translateY: translateY.get()}],
    }));

    return <Animated.View style={[styles.floatingMessageCounterWrapper, wrapperStyle]} />;
}
```

```tsx
// GOOD: hoist module constants once at module scope
const TRANSLATION_SCAN_LINE_HEIGHT = CONST.RECEIPT.TRANSLATION_SCAN_LINE_HEIGHT;

function ReceiptScanningLine({displayHeight}: Props) {
    const progress = useSharedValue(0);

    const animatedStyle = useAnimatedStyle(() => ({
        top: progress.get() * (displayHeight - TRANSLATION_SCAN_LINE_HEIGHT),
    }));
}
```

```tsx
// GOOD: extract render-scope primitives before the hook, or call a standalone module-scope worklet
const inactiveTrackColor = theme.icon;
const activeTrackColor = theme.success;
const animatedSwitchTrackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(offsetX.get(), [OFFSET_X.OFF, OFFSET_X.ON], [inactiveTrackColor, activeTrackColor]),
}));
```

### Not a violation

```tsx
// Accessing styles.*, CONST.*, or StyleUtils.* outside worklets (in JSX or ordinary JS callbacks)
<Animated.View style={[styles.textInputLabelContainer, animatedStyle]} />
```

```tsx
// Capturing a small local object or SharedValue (even if its local name is `spacing`)
const animatedStyle = useAnimatedStyle(() => ({
    paddingBottom: spacing.get(),
}));
```

---

### Review Metadata

Flag when ALL of these are true:

- The code is inside a Reanimated, Worklets, Gesture Handler, Keyboard Controller, or LiveMarkdown worklet: `useAnimatedStyle`, `useAnimatedProps`, `useDerivedValue`, `useAnimatedReaction`, `useAnimatedScrollHandler`, `useFrameCallback`, `useKeyboardHandler`, `withTiming` / `withSpring` / `withDecay` / `withRepeat` completion callbacks, `runOnUI` / `scheduleOnUI`, gesture callbacks without `runOnJS: true`, or any function containing `'worklet'`.
- The worklet body directly references one of these large outer objects:
  - `styles` from `useThemeStyles()`
  - `StyleUtils` from `useStyleUtils()`
  - `theme` from `useTheme()`
  - `CONST` from `@src/CONST`
  - `variables` from `@styles/variables`
  - `spacing` from `@styles/utils/spacing`
- The file runs on native (shared `.ts`/`.tsx` without a sibling `.native.ts`/`.native.tsx`, or `.native.*` / `.ios.*` / `.android.*`).

**DO NOT flag if:**

- The file is web-only (`.web.ts`/`.web.tsx`) or shadowed by a sibling `.native.ts`/`.native.tsx` where native uses a separate file (unless keeping web/native parity on an extracted helper).
- The identifier is a local `SharedValue`, prop, or small constant object that happens to share a name (for example `const spacing = useSharedValue(0)`).
- The reference is inside a `runOnJS: true` gesture callback or outside any worklet body.

**Fix:**

- For `CONST`, `variables`, or `spacing`: hoist the needed primitive values to module-scope constants above the component or worklet.
- For `styles` or `theme`: compose static styles in JSX (`style={[styles.foo, animatedStyle]}`), or extract the needed primitive values (`const activeColor = theme.success`) in render scope before the worklet hook.
- For worklet helpers on `styles` or `StyleUtils`: extract them as standalone module-scope `'worklet'` functions (passing any theme colors as primitive arguments) so callers capture only the helper function.

**Search Patterns** (hints for reviewers):
- `(useAnimatedStyle|useAnimatedProps|useDerivedValue|useAnimatedReaction|useAnimatedScrollHandler|useKeyboardHandler)\([\s\S]{0,400}\b(styles|StyleUtils|theme|CONST|variables|spacing)\.`
- `'worklet'[\s\S]{0,600}\b(styles|StyleUtils|theme|CONST|variables|spacing)\.`
