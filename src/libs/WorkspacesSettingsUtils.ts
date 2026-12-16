import type {LocaleContextProps} from '@components/LocaleContextProvider';

import type {CurrencyListActionsContextType} from '@hooks/useCurrencyList';

import CONST from '@src/CONST';
import type {Policy, ReportAttributesDerivedValue} from '@src/types/onyx';

import type {OnyxEntry} from 'react-native-onyx';
import type {ValueOf} from 'type-fest';

import {isRecord} from './ObjectUtils';
import {getConnectionExporters, isPolicyAdmin, isPolicyApprover, isPolicyAuditor} from './PolicyUtils';

type BrickRoad = ValueOf<typeof CONST.BRICK_ROAD_INDICATOR_STATUS> | undefined;

/**
 * @returns BrickRoad for the given reportID using reportAttributes
 */
const getBrickRoadForPolicy = (reportID: string, reportAttributes: ReportAttributesDerivedValue['reports'] | undefined): BrickRoad => {
    return reportAttributes?.[reportID]?.brickRoadStatus;
};

function getChatTabBrickRoadReportID(orderedReportIDs: string[], reportAttributes: ReportAttributesDerivedValue['reports'] | undefined): string | undefined {
    if (!orderedReportIDs.length) {
        return undefined;
    }

    let reportIDWithGBR: string | undefined;

    for (const reportID of orderedReportIDs) {
        const brickRoad = getBrickRoadForPolicy(reportID, reportAttributes);
        if (brickRoad === CONST.BRICK_ROAD_INDICATOR_STATUS.INFO) {
            reportIDWithGBR = reportID;
        }
        if (brickRoad === CONST.BRICK_ROAD_INDICATOR_STATUS.ERROR) {
            return reportID;
        }
    }

    return reportIDWithGBR;
}

function getChatTabBrickRoad(orderedReportIDs: string[], reportAttributes: ReportAttributesDerivedValue['reports'] | undefined): BrickRoad | undefined {
    const reportID = getChatTabBrickRoadReportID(orderedReportIDs, reportAttributes);
    return reportID ? getBrickRoadForPolicy(reportID, reportAttributes) : undefined;
}

/**
 * @param error workspace change owner error
 * @param translate translation function
 * @param policy policy object
 * @param accountLogin account login/email
 * @returns ownership change checks page display text's
 */
function getOwnershipChecksDisplayText(
    error: ValueOf<typeof CONST.POLICY.OWNERSHIP_ERRORS>,
    translate: LocaleContextProps['translate'],
    convertToDisplayString: CurrencyListActionsContextType['convertToDisplayString'],
    policy: OnyxEntry<Policy>,
    accountLogin: string | undefined,
) {
    let title;
    let text;
    let buttonText;

    const changeOwner = policy?.errorFields?.changeOwner;
    // The ownership checks store these two errors' details as objects, not as the messages the errorFields type describes
    const subscriptionDetails: unknown = changeOwner?.subscription;
    const ownerOwesAmountDetails: unknown = changeOwner?.ownerOwesAmount;
    const subscription = isRecord(subscriptionDetails) ? subscriptionDetails : undefined;
    const ownerOwesAmount = isRecord(ownerOwesAmountDetails) ? ownerOwesAmountDetails : undefined;

    switch (error) {
        case CONST.POLICY.OWNERSHIP_ERRORS.AMOUNT_OWED:
            title = translate('workspace.changeOwner.amountOwedTitle');
            text = translate('workspace.changeOwner.amountOwedText');
            buttonText = translate('workspace.changeOwner.amountOwedButtonText');
            break;
        case CONST.POLICY.OWNERSHIP_ERRORS.OWNER_OWES_AMOUNT:
            title = translate('workspace.changeOwner.ownerOwesAmountTitle');
            text = translate(
                'workspace.changeOwner.ownerOwesAmountText',
                typeof ownerOwesAmount?.ownerEmail === 'string' ? ownerOwesAmount.ownerEmail : '',
                convertToDisplayString(
                    typeof ownerOwesAmount?.amount === 'number' ? ownerOwesAmount.amount : undefined,
                    typeof ownerOwesAmount?.currency === 'string' ? ownerOwesAmount.currency : undefined,
                ),
            );
            buttonText = translate('workspace.changeOwner.ownerOwesAmountButtonText');
            break;
        case CONST.POLICY.OWNERSHIP_ERRORS.SUBSCRIPTION:
            title = translate('workspace.changeOwner.subscriptionTitle');
            text = translate(
                'workspace.changeOwner.subscriptionText',
                typeof subscription?.ownerUserCount === 'number' ? subscription.ownerUserCount : 0,
                typeof subscription?.totalUserCount === 'number' ? subscription.totalUserCount : 0,
            );
            buttonText = translate('workspace.changeOwner.subscriptionButtonText');
            break;
        case CONST.POLICY.OWNERSHIP_ERRORS.DUPLICATE_SUBSCRIPTION:
            title = translate('workspace.changeOwner.duplicateSubscriptionTitle');
            text = translate('workspace.changeOwner.duplicateSubscriptionText', changeOwner?.duplicateSubscription ?? '', policy?.name ?? '');
            buttonText = translate('workspace.changeOwner.duplicateSubscriptionButtonText');
            break;
        case CONST.POLICY.OWNERSHIP_ERRORS.HAS_FAILED_SETTLEMENTS:
            title = translate('workspace.changeOwner.hasFailedSettlementsTitle');
            text = translate('workspace.changeOwner.hasFailedSettlementsText', accountLogin ?? '');
            buttonText = translate('workspace.changeOwner.hasFailedSettlementsButtonText');
            break;
        case CONST.POLICY.OWNERSHIP_ERRORS.FAILED_TO_CLEAR_BALANCE:
            title = translate('workspace.changeOwner.failedToClearBalanceTitle');
            text = translate('workspace.changeOwner.failedToClearBalanceText');
            buttonText = translate('workspace.changeOwner.failedToClearBalanceButtonText');
            break;
        default:
            title = '';
            text = '';
            buttonText = '';
            break;
    }

    return {title, text, buttonText};
}

function getLeaveWorkspaceConfirmationPrompt(
    policy: OnyxEntry<Policy>,
    userEmail: string,
    ownerDisplayName: string,
    translate: LocaleContextProps['translate'],
    isApproverOfOutstandingReports = false,
): string {
    const exporters = getConnectionExporters(policy);

    if (policy?.achAccount?.reimburser === userEmail) {
        return translate('common.leaveWorkspaceReimburser');
    }

    if (policy?.technicalContact === userEmail) {
        return translate('common.leaveWorkspaceConfirmationTechContact', ownerDisplayName);
    }

    if (exporters.some((exporter) => exporter === userEmail)) {
        return translate('common.leaveWorkspaceConfirmationExporter', ownerDisplayName);
    }

    if (isPolicyApprover(policy, userEmail) || isApproverOfOutstandingReports) {
        return translate('common.leaveWorkspaceConfirmationApprover', ownerDisplayName);
    }

    if (isPolicyAdmin(policy)) {
        return translate('common.leaveWorkspaceConfirmationAdmin');
    }

    if (isPolicyAuditor(policy)) {
        return translate('common.leaveWorkspaceConfirmationAuditor');
    }

    return translate('common.leaveWorkspaceConfirmation');
}

export {getChatTabBrickRoadReportID, getBrickRoadForPolicy, getChatTabBrickRoad, getOwnershipChecksDisplayText, getLeaveWorkspaceConfirmationPrompt};
export type {BrickRoad};
