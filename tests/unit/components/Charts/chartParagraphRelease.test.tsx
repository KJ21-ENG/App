import {render} from '@testing-library/react-native';

import useChartParagraphs from '@components/Charts/hooks/useChartParagraphs';
import type * as UseReleaseParagraphsModule from '@components/Charts/hooks/useReleaseParagraphs';
import type {ParagraphWithWidth} from '@components/Charts/types';

import type {SkTypefaceFontProvider} from 'react-native-skia';

import {useLayoutEffect} from 'react';
import {scheduleOnUI} from 'react-native-worklets';

import createMock from '../../../utils/createMock';

type BuiltParagraph = {
    text: string;
    layout: jest.Mock;
    getLongestLine: jest.Mock;
    dispose: jest.Mock;
};

const {default: useReleaseParagraphsWeb} = jest.requireActual<typeof UseReleaseParagraphsModule>('@components/Charts/hooks/useReleaseParagraphs/index.ts');
const {default: useReleaseParagraphsNative} = jest.requireActual<typeof UseReleaseParagraphsModule>('@components/Charts/hooks/useReleaseParagraphs/index.native.ts');

const mockBuiltParagraphs: BuiltParagraph[] = [];
const mockUIQueue: Array<() => void> = [];
const mockUseReleaseParagraphs = jest.fn<void, [ParagraphWithWidth[]]>();

jest.mock('@components/Charts/hooks/useReleaseParagraphs', () => ({
    __esModule: true,
    default: (paragraphs: ParagraphWithWidth[]) => mockUseReleaseParagraphs(paragraphs),
}));

// Collects UI jobs so that a test decides when they run, the way draws wait for the next frame.
jest.mock('react-native-worklets', () => ({
    ...jest.requireActual<Record<string, unknown>>('react-native-worklets/src/mock'),
    scheduleOnUI: (job: () => void) => mockUIQueue.push(job),
}));

jest.mock('react-native-skia', () => ({
    FontWeight: {Normal: 400},
    TextAlign: {Center: 2},
    Skia: {
        Color: (color: string) => color,
        ParagraphBuilder: {
            Make: () => {
                let pendingText = '';
                const builder = {
                    reset: () => {
                        pendingText = '';
                    },
                    pushStyle: () => builder,
                    addText: (text: string) => {
                        pendingText = text;
                        return builder;
                    },
                    pop: () => builder,
                    build: () => {
                        const paragraph: BuiltParagraph = {text: pendingText, layout: jest.fn(), getLongestLine: jest.fn(() => 10), dispose: jest.fn()};
                        mockBuiltParagraphs.push(paragraph);
                        return paragraph;
                    },
                };
                return builder;
            },
        },
    },
}));

const fontManager = createMock<SkTypefaceFontProvider>({});

/** Every label that was drawn, and whether it had already been disposed at that moment. */
const drawnLabels: Array<{text: string; wasDisposed: boolean}> = [];

/** Draws its labels like the Skia canvas does: the draw is queued when React commits and runs later. */
function Labels({labels}: {labels: string[]}) {
    const paragraphs = useChartParagraphs(labels, fontManager, 12, '#000000', 500);

    useLayoutEffect(() => {
        scheduleOnUI(() => {
            for (const {para} of paragraphs) {
                const built = mockBuiltParagraphs.find((paragraph) => Object.is(paragraph, para));
                if (built) {
                    drawnLabels.push({text: built.text, wasDisposed: built.dispose.mock.calls.length > 0});
                }
            }
        });
    }, [paragraphs]);

    return null;
}

function runUIQueue() {
    for (const job of mockUIQueue.splice(0)) {
        job();
    }
}

function getDisposeCounts(...texts: string[]) {
    return texts.map((text) => mockBuiltParagraphs.filter((paragraph) => paragraph.text === text).map((paragraph) => paragraph.dispose.mock.calls.length));
}

describe('Release of drawn chart paragraphs', () => {
    beforeEach(() => {
        mockBuiltParagraphs.length = 0;
        mockUIQueue.length = 0;
        drawnLabels.length = 0;
    });

    describe('on web', () => {
        beforeEach(() => {
            mockUseReleaseParagraphs.mockImplementation(useReleaseParagraphsWeb);
        });

        it('keeps the labels on screen until the next set has been drawn, then disposes them once', () => {
            // Given a chart that has drawn its first labels
            const {rerender} = render(<Labels labels={['Jan', 'Feb']} />);
            runUIQueue();
            expect(getDisposeCounts('Jan', 'Feb')).toEqual([[0], [0]]);

            // When new labels are committed but their draw is still waiting
            rerender(<Labels labels={['Mar', 'Apr']} />);

            // Then the labels on screen are still alive
            expect(getDisposeCounts('Jan', 'Feb')).toEqual([[0], [0]]);

            // When the queued draw runs
            runUIQueue();

            // Then only the replaced labels are disposed
            expect(getDisposeCounts('Jan', 'Feb', 'Mar', 'Apr')).toEqual([[1], [1], [0], [0]]);
        });

        it('disposes the last labels after the chart unmounts', () => {
            // Given a chart that has drawn its labels
            const {unmount} = render(<Labels labels={['Jan', 'Feb']} />);
            runUIQueue();

            // When it unmounts
            unmount();
            expect(getDisposeCounts('Jan', 'Feb')).toEqual([[0], [0]]);
            runUIQueue();

            // Then nothing is left in WASM memory
            expect(getDisposeCounts('Jan', 'Feb')).toEqual([[1], [1]]);
        });

        it('never draws a disposed label, even when several updates and the unmount wait in one queue', () => {
            // Given updates that arrive faster than they are drawn
            const {rerender, unmount} = render(<Labels labels={['Jan']} />);
            rerender(<Labels labels={['Feb']} />);
            rerender(<Labels labels={['Mar']} />);
            unmount();

            // When all queued work runs at once
            runUIQueue();

            // Then every draw came before the release of its labels, and every label was disposed once
            expect(drawnLabels).toEqual([
                {text: 'Jan', wasDisposed: false},
                {text: 'Feb', wasDisposed: false},
                {text: 'Mar', wasDisposed: false},
            ]);
            expect(getDisposeCounts('Jan', 'Feb', 'Mar')).toEqual([[1], [1], [1]]);
        });

        it('skips empty labels, which have no paragraph', () => {
            // Given a skipped tick between two labels
            const {unmount} = render(<Labels labels={['Jan', '', 'Mar']} />);

            // When the chart unmounts
            unmount();

            // Then the release passes over the gap
            expect(runUIQueue).not.toThrow();
            expect(getDisposeCounts('Jan', 'Mar')).toEqual([[1], [1]]);
        });
    });

    describe('on native', () => {
        it('never disposes a label, because the recorded drawing still reads it', () => {
            // Given a chart that uses the native hook
            mockUseReleaseParagraphs.mockImplementation(useReleaseParagraphsNative);
            const {rerender, unmount} = render(<Labels labels={['Jan']} />);
            runUIQueue();

            // When its labels change and it unmounts
            rerender(<Labels labels={['Feb']} />);
            runUIQueue();
            unmount();
            runUIQueue();

            // Then both labels are left to the garbage collector
            expect(getDisposeCounts('Jan', 'Feb')).toEqual([[0], [0]]);
        });
    });
});
