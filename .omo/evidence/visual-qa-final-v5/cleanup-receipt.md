Cleanup completed before verdict recording:

- Closed all QA-created in-app browser tabs; browser.tabs.list() returned [].
- Reset the in-app browser viewport capability.
- Stopped QA-created vinext servers on ports 3000 and 4173; lsof showed no listener on either port afterward.
- No source files were edited.
