# `react-native-onyx` patches

### [react-native-onyx+3.0.169.patch](react-native-onyx+3.0.169.patch)

- Reason: Start SQLiteProvider.init() synchronously inside Onyx.init() so SQLite I/O overlaps JS setup,
  and split initial SQLite hydration into boot-critical keys vs deferred chat history/metadata collections
  (reportActions_*, reportMetadata_*, reportDraftComment_*, etc.) which hydrate post-splash or on demand.
