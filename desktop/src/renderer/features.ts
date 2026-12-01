// Features register themselves with the extension points in app/extensions.ts.
// Each import below adds one; order is the order of their menu items and marks.
import "./app/AIFeature";
import "./views/InsightsPanel";
import "./views/PassageLinksView";
import "./views/SourceMarksView";
import "./views/CommentsList";
import "./app/SuggestionsFeature";
import "./views/SessionMenu"; // with app/SessionController
export {};
