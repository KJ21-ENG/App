import ImageSVG from '@components/ImageSVG';

import useResponsiveLayout from '@hooks/useResponsiveLayout';
import useStyleUtils from '@hooks/useStyleUtils';
import useThemeIllustrations from '@hooks/useThemeIllustrations';
import useWindowDimensions from '@hooks/useWindowDimensions';

import variables from '@styles/variables';

import CONST from '@src/CONST';

import React from 'react';
import {View} from 'react-native';
import Animated, {useReducedMotion} from 'react-native-reanimated';

function AnimatedEmptyStateBackground() {
    const StyleUtils = useStyleUtils();
    const {windowWidth} = useWindowDimensions();
    const {shouldUseNarrowLayout} = useResponsiveLayout();
    const illustrations = useThemeIllustrations();
    const illustrationWidth = CONST.EMPTY_STATE_BACKGROUND.ASPECT_RATIO * CONST.EMPTY_STATE_BACKGROUND.WIDE_SCREEN.IMAGE_HEIGHT; // or whatever your SVG's natural width is
    const maxBackgroundWidth = variables.sideBarWidth + illustrationWidth;
    // If window width is greater than the max background width, repeat the background image
    const numberOfRepeats = windowWidth > maxBackgroundWidth ? Math.ceil(windowWidth / illustrationWidth) : 1;

    // Test build: no gyroscope. The image keeps the scale the animated one has and never moves.
    const isReducedMotionEnabled = useReducedMotion();
    const animatedStyles = !shouldUseNarrowLayout || isReducedMotionEnabled ? {} : {transform: [{scale: 1.15}]};

    return (
        <View style={StyleUtils.getReportWelcomeBackgroundContainerStyle()}>
            <Animated.View style={[StyleUtils.getReportWelcomeBackgroundImageStyle(shouldUseNarrowLayout), animatedStyles]}>
                {Array.from({length: numberOfRepeats}).map((_, index) => (
                    <ImageSVG
                        // eslint-disable-next-line react/no-array-index-key
                        key={index}
                        src={illustrations.EmptyStateBackgroundImage}
                        width={numberOfRepeats > 1 ? illustrationWidth : undefined}
                        style={{position: 'absolute', left: index * illustrationWidth}}
                        preserveAspectRatio="xMidYMid slice"
                    />
                ))}
            </Animated.View>
        </View>
    );
}

export default AnimatedEmptyStateBackground;
