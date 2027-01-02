/** Says what iOS has of the app's Live Activity, and leaves an ended one on the lock screen. */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
// The iPhone's own file: TypeScript otherwise takes the empty one.
import { showDay } from '@/lib/live-activity/native.ios';

const has = () => {
  if (showDay.getInstances().length > 0) return 'activity running';
  return showDay.getEndedInstances().length > 0 ? 'an ended activity' : 'no activity';
};

export default function NativePreview(): React.JSX.Element {
  const [live, setLive] = React.useState('');
  const [left, setLeft] = React.useState('');
  React.useEffect(() => {
    const timer = setInterval(() => setLive(has()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const leave = async () => {
    try {
      const one = showDay.start({
        hidden: false, title: 'Left behind', place: 'Test', seat: null, countTo: null, countWords: '', countLabel: '',
        pill: 'Test', later: 'Test', times: [], foot: '', button: 'Open show', ticketsUrl: 'showbook:///',
      });
      await one.end('default');
      // iOS can take a moment to say that it ended.
      for (let tries = 0; tries < 20 && showDay.getEndedInstances().length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 250));
      setLeft(`${showDay.getEndedInstances().length} left on the lock screen`);
    } catch (err) {
      setLeft(String(err));
    }
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24, backgroundColor: 'white' }}>
      <Pressable accessibilityRole="button" testID="preview-leave" onPress={() => void leave()}>
        <Text style={{ fontSize: 20 }}>leave one</Text>
      </Pressable>
      <Text>{live}</Text>
      <Text>{left}</Text>
    </View>
  );
}
