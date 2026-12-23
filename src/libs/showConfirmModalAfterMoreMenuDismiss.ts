import type useConfirmModal from '@hooks/useConfirmModal';

import CONST from '@src/CONST';

import getPlatform from './getPlatform';
import TransitionTracker from './Navigation/TransitionTracker';

type ShowConfirmModal = ReturnType<typeof useConfirmModal>['showConfirmModal'];
type ShowConfirmModalOptions = Parameters<ShowConfirmModal>[0];
type ShowConfirmModalResult = Awaited<ReturnType<ShowConfirmModal>>;

/** Call this to show a confirm modal right after a popover menu dismisses; on iOS defer until interactions finish so the confirm modal can present. */
function showConfirmModalAfterMoreMenuDismiss(showConfirmModal: ShowConfirmModal, options: ShowConfirmModalOptions): Promise<ShowConfirmModalResult> {
    if (getPlatform() !== CONST.PLATFORM.IOS) {
        return showConfirmModal(options);
    }

    return new Promise((resolve) => {
        // Do not wait for an upcoming transition: menus run their action after they have closed, and the Approve button has no menu,
        // so nothing would start and the modal would only open after the full timeout.
        TransitionTracker.runAfterTransitions({
            callback: () => {
                showConfirmModal(options).then(resolve);
            },
        });
    });
}

export default showConfirmModalAfterMoreMenuDismiss;
