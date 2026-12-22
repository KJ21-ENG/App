# `react-native-reanimated` patches

### [react-native-reanimated+4.8.1+001+release-unmounted-subtrees-from-ui-runtime.patch](react-native-reanimated+4.8.1+001+release-unmounted-subtrees-from-ui-runtime.patch)

- Reason:

    ```
    Reanimated copies a handle to every animated view into the UI runtime. The handle holds the view's shadow node and, through
    it, all of the node's children, so a closed screen stays in native memory until the UI runtime collects garbage. That
    runtime's own heap is small, so it rarely does. The UI runtime only uses the handle to identify the view, so the patch gives
    it a copy of the node without children.
    ```

- Upstream PR/issue: https://github.com/software-mansion/react-native-reanimated/issues/11501, https://github.com/software-mansion/react-native-reanimated/issues/11511
- E/App issue: none yet
- PR introducing patch: none yet
