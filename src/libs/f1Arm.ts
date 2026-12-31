import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). Every new create form gets the next arm, so the arms take turns inside one app process.
 * today = as shipped
 * keep = the tab under the form is not remounted
 * defer = the covered chat mounts its messages as a transition
 * light = the covered chat draws 250 instead of 1500 beyond the screen
 * all = keep + defer + light
 * none = nothing is mounted under the form (ceiling)
 */
const ARMS = ['today', 'keep', 'defer', 'light', 'all', 'none'] as const;

type Arm = (typeof ARMS)[number];

const f1: {arm: Arm; count: number; formKey?: string} = {arm: 'today', count: 0};

function nextArm(formKey: string | undefined): Arm {
    // One form keeps its arm, also when its destination changes
    if (formKey && f1.formKey === formKey) {
        return f1.arm;
    }
    f1.formKey = formKey;
    f1.arm = ARMS.at(f1.count % ARMS.length) ?? 'today';
    f1.count += 1;
    Log.info(`[F1] arm ${f1.arm} number ${f1.count}`);
    return f1.arm;
}

function isArm(...arms: Arm[]) {
    return arms.includes(f1.arm);
}

export {isArm, nextArm};
