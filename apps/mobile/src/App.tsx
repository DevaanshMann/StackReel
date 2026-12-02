import { Text } from "react-native";
import { Screen, textStyles } from "./Screen";

export default function App() {
  return (
    <Screen>
      <Text style={textStyles.body}>Open StackReel on iOS or Android to preview and export your reel.</Text>
    </Screen>
  );
}
