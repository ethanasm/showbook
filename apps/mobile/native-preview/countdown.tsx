/** The smallest widget and Live Activity that prove the build works. Not a design. */
import { HStack, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, createWidget } from 'expo-widgets';

export interface Countdown {
  title: string;
  status: string;
}

// Each function is turned into text and run by the widget, so it can't use
// anything declared outside it except the imported components.
export const nextShow = createWidget<Countdown>('NextShow', (props) => {
  'widget';
  return (
    <VStack modifiers={[containerBackground('#0C0C0C', 'widget')]}>
      <Text modifiers={[font({ weight: 'bold', size: 16 })]}>{props.title}</Text>
      <Text>{props.status}</Text>
    </VStack>
  );
});

export const showActivity = createLiveActivity<Countdown>('ShowCountdown', (props) => {
  'widget';
  return {
    banner: (
      <HStack>
        <Text modifiers={[font({ weight: 'bold', size: 16 })]}>{props.title}</Text>
        <Text>{props.status}</Text>
      </HStack>
    ),
    compactLeading: <Text>{props.status}</Text>,
    compactTrailing: <Text>{props.status}</Text>,
    minimal: <Text>{props.status}</Text>,
  };
});
