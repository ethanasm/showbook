/** Updates the test widget, and shows what iOS says it has. */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { nextShow } from '@/lib/native-preview-countdown';

export default function NativePreview(): React.JSX.Element {
  const [result, setResult] = React.useState('nothing yet');
  const show = (status: string) => async () => {
    try {
      nextShow.updateSnapshot({ title: 'Test show', status });
      const [entry] = await nextShow.getTimeline();
      setResult(`widget ${entry?.props.status ?? 'empty'}`);
    } catch (err) {
      setResult(`failed: ${String(err)}`);
    }
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24, backgroundColor: 'white' }}>
      {['soon', 'over'].map((status) => (
        <Pressable key={status} accessibilityRole="button" testID={`preview-${status}`} onPress={() => void show(status)()}>
          <Text style={{ fontSize: 20 }}>{status}</Text>
        </Pressable>
      ))}
      <Text testID="preview-result">{result}</Text>
    </View>
  );
}
