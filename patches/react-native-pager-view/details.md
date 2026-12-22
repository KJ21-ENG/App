# `react-native-pager-view` patches

### [react-native-pager-view+10.0.3+001+release-closed-pagers-on-android.patch](react-native-pager-view+10.0.3+001+release-closed-pagers-on-android.patch)

- Reason:

    ```
    Jetpack Compose 1.7 leaves a focus listener in the window when a pager is removed while its screen is still
    animating out. That listener keeps the pager and its whole closed screen in memory until the app restarts.
    Compose 1.8 removes the listener. This patch raises the Compose version that the library asks for.
    ```

- Upstream PR/issue: 🛑
- E/App issue: 🛑
- PR Introducing Patch: 🛑
