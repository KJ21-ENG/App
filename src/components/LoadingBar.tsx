import useThemeStyles from '@hooks/useThemeStyles';

import CONST from '@src/CONST';

import React, {useEffect} from 'react';
import Animated, {cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming} from 'react-native-reanimated';

type LoadingBarProps = {
    shouldShow: boolean;
};

function LoadingBar({shouldShow}: LoadingBarProps) {
    const left = useSharedValue(0);
    const width = useSharedValue(0);
    const opacity = useSharedValue(0);
    const styles = useThemeStyles();

    useEffect(() => {
        if (shouldShow) {
            left.set(0);
            width.set(0);
            opacity.set(withTiming(1, {duration: CONST.ANIMATED_PROGRESS_BAR_OPACITY_DURATION}));

            // Scratch diagnostic: a still bar, no repeating animation.
            left.set(0);
            width.set(100);
        } else {
            opacity.set(
                withTiming(0, {duration: CONST.ANIMATED_PROGRESS_BAR_OPACITY_DURATION}, () => {
                    cancelAnimation(left);
                    cancelAnimation(width);
                }),
            );
        }
        // we want to update only when shouldShow changes
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shouldShow]);

    const animatedIndicatorStyle = useAnimatedStyle(() => ({
        left: `${left.get()}%`,
        width: `${width.get()}%`,
    }));

    const animatedContainerStyle = useAnimatedStyle(() => ({
        opacity: opacity.get(),
    }));

    return (
        <Animated.View style={[styles.progressBarWrapper, styles.userSelectNone, animatedContainerStyle]}>
            <Animated.View style={[styles.progressBar, animatedIndicatorStyle]} />
        </Animated.View>
    );
}

export default LoadingBar;
