/** The smallest widget that proves the build works. Not a design. */
import { Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

export interface Countdown {
  title: string;
  status: string;
}

// The function is turned into text and run by the widget, so it can't use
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
