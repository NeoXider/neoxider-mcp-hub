// Five independent prompts per intent. Grouping by family makes repeated or
// closely related examples visible in the report instead of inflating n silently.
const rows = [];
function family(tool, ...prompts) {
  if (prompts.length !== 5) throw new Error("Expected five prompts per family");
  prompts.forEach((prompt, index) => rows.push({ id: tool + "-" + (index + 1), prompt, expect: tool }));
}

family("browser_navigate",
  "Open https://example.com in the current browser tab.",
  "Point the browser at https://docs.example.org/help.",
  "In this tab, visit https://example.net/archive/2024.",
  "Load the page at https://example.com/about in the browser.",
  "Navigate the active tab directly to https://example.org/#intro.");
family("browser_resize",
  "Resize the browser window to 1280 by 720 pixels.",
  "Set this browser viewport to 390 pixels wide and 844 high.",
  "Switch the browser dimensions to a square 900 x 900.",
  "Make the browser 1920 pixels across and 1080 pixels tall.",
  "For tablet testing, change the window size to 768 by 1024.");
family("browser_take_screenshot",
  "Take a screenshot of the current browser page.",
  "Capture a PNG of the visible browser viewport.",
  "Save a screenshot of the entire open web page as review.png.",
  "Give me a JPEG screenshot of the browser at its current scroll position.",
  "Capture the current browser screen as a bitmap image.");
family("browser_navigate_back",
  "Go back one page in browser history.",
  "Return this tab to the URL it displayed immediately before this one.",
  "Use the browser back button once.",
  "Undo the last navigation in this tab using history.",
  "Step backwards one entry in this browser window.");
family("browser_console_messages",
  "List all console errors for the current page.",
  "Show warning-level browser console messages.",
  "Get the current page's debug console log.",
  "Read the browser console including informational messages.",
  "Report JavaScript console output for the open tab.");
family("browser_tabs",
  "List open tabs in the browser.",
  "Switch to the tab at index 2.",
  "Create a new blank tab in the current browser.",
  "Select browser tab zero.",
  "Tell me the titles of all tabs in this window.");
family("browser_wait_for",
  "Wait until the page displays 'Export ready'.",
  "Pause browser automation until the 'Loading' text disappears.",
  "In this tab wait for the words 'Saved locally'.",
  "Wait five seconds in the browser before continuing.",
  "Stay on this page until 'Processing request' goes away.");
family("browser_handle_dialog",
  "Accept the JavaScript confirmation dialog that is already open.",
  "Dismiss the current browser alert dialog.",
  "Enter 'Draft A' into the open JavaScript prompt and confirm it.",
  "Cancel the browser's pending confirm dialog.",
  "Click OK on the current native browser alert.");
family("browser_press_key",
  "Press Escape in the focused browser page.",
  "Send a single ArrowDown key to this tab.",
  "Hit Enter in the browser's focused control.",
  "Press PageUp once on the current page.",
  "Send the Tab key to the browser.");
family("browser_snapshot",
  "Get an accessibility snapshot of the current browser page.",
  "Show this page's accessibility tree, with element references.",
  "Capture a text snapshot of the active tab's accessible controls.",
  "Read the current page as a structured accessibility tree.",
  "List the accessible nodes of the browser document in a snapshot.");
family("browser_network_requests",
  "List all browser requests on this page including static assets.",
  "Show the network request log for this tab, excluding static files.",
  "Fetch a summary of all network traffic since this page loaded.",
  "List requests made by the current page, including images and stylesheets.",
  "Give me the browser network request list without static resources.");
family("browser_network_request",
  "Show details of browser network request number 2.",
  "Open the details of the request at index 4 in the browser network log.",
  "Fetch the response body for the browser request at index 7.",
  "Read the request and response headers for browser request 1.",
  "Inspect only network request 12 from the current browser network list.");
family("browser_click",
  "Click the button with known element ref e5 in the current tab.",
  "Double-click the browser element at ref e29.",
  "Right-click the link identified by browser ref e8.",
  "Click once on the already identified page element e12.",
  "Left-click the browser checkbox with ref e4.");
family("browser_hover",
  "Hover over browser element e3 without clicking.",
  "Move the browser pointer onto the button with known ref e28.",
  "Trigger hover on the navigation item at ref e14.",
  "Rest the pointer on element e19 in the browser.",
  "Mouse over the page's product card with reference e42.");
family("browser_select_option",
  "Select 'Green' from the native browser select at ref e32.",
  "Choose the option 'Basic' in the dropdown with browser ref e7.",
  "Set the native select at page ref e13 to 'March'.",
  "In the browser multi-select with ref e18 choose 'A' and 'B'.",
  "Pick 'Europe' in the HTML select with ref e6.");

family("create_entities",
  "Create a new person entity named Alice in my knowledge graph.",
  "Add a project node called Orchard to the knowledge graph.",
  "Create the entities Polaris and Cirrus, both products, in graph memory.",
  "Insert a new organization named Atlas into the knowledge graph.",
  "Add a city entity named Bergen to graph memory.");
family("create_relations",
  "In the knowledge graph link Alice to Acme with a works_at relation.",
  "Record the directed graph relation Project A depends_on Library B.",
  "Connect Mira to Leo using a mentors edge in graph memory.",
  "Add the relationship Berlin located_in Germany to my graph.",
  "In memory create an owns relation from Kim to Studio.");
family("add_observations",
  "Add 'prefers tea' to the observations of the existing graph entity Ada.",
  "Record a new observation 'founded in 2011' on graph node Northwind.",
  "Append 'uses metric units' to what graph memory knows about Sam.",
  "For existing graph entity Falcon, save the observation 'delivery paused'.",
  "Add the fact 'supports dark mode' to the existing memory node Editor.");
family("delete_entities",
  "Delete the entity ObsoleteProject from the knowledge graph.",
  "Remove graph nodes TrialOne and TrialTwo entirely.",
  "Erase the whole entity OldOffice from graph memory.",
  "Discard the knowledge graph node DraftV1 including its edges.",
  "Delete the memory entity Placeholder and all its observations.");
family("delete_observations",
  "From graph entity Sam remove only the observation 'on leave'.",
  "Delete the fact 'beta' from memory node Product, keeping the node.",
  "Forget the observation 'prefers coffee' on graph entity Eve.",
  "Remove 'temporarily closed' from Cafe's graph observations.",
  "Drop the graph observation 'obsolete' from API without deleting the entity.");
family("delete_relations",
  "Remove the graph relation Ada works_at Lab but keep both nodes.",
  "Delete the edge Project depends_on Legacy in my knowledge graph.",
  "Unlink the mentors relationship from Ren to Bo in graph memory.",
  "Erase just the graph relation Desk located_in Lobby.",
  "Drop the owns edge from Pat to Bike in the knowledge graph.");
family("read_graph",
  "Read my entire knowledge graph.",
  "Show all nodes and relationships stored in graph memory.",
  "Return the complete graph including observations.",
  "Retrieve every entity and edge in the knowledge graph.",
  "Dump graph memory in full without filtering.");
family("search_nodes",
  "Find knowledge graph nodes matching 'database migration'.",
  "Search graph memory for mentions of 'winter'.",
  "Look up all graph entities related to the text 'tablet design'.",
  "Run a knowledge graph keyword search for 'budget'.",
  "Which stored nodes mention 'apples' in my knowledge graph?");
family("open_nodes",
  "Open the exact named graph nodes Alice and Bob.",
  "Read the graph entity named ReleasePlan by exact name.",
  "Retrieve knowledge graph nodes Alpha, Beta and Gamma by their names.",
  "Fetch the exact entity DeepBlue from graph memory.",
  "Open the memory nodes named Iris and Poppy, using exact names.");

family("get-sum",
  "Use the arithmetic tool to add 17 and 25.",
  "Ask the addition utility to sum -3 and 11.",
  "Compute 0.25 plus 0.75 with the sum tool.",
  "Use the tool for adding two numbers on 130 and 240.",
  "Get the total of 805 and 91 via the arithmetic server.");
family("echo",
  "Use the echo utility to repeat 'ping'.",
  "Send 'hello world' to the server echo tool.",
  "Test the echo endpoint with 'abc-123'.",
  "Have the echo utility return the literal word 'ready'.",
  "Use the server that mirrors a string to echo '雪'.");
family("get-tiny-image",
  "Return the tiny MCP logo image.",
  "Get the server's miniature MCP logo.",
  "Show the built-in tiny MCP image.",
  "Fetch the small demo MCP logo as an image.",
  "Use the demo tool returning a miniature MCP icon.");
family("gzip-file-as-resource",
  "Compress report.txt into a gzip resource.",
  "Gzip the single file events.csv with the compression tool.",
  "Return a gzip-compressed resource for notes.md.",
  "Use gzip on archive.log and return the compressed file.",
  "Turn sample.xml into a compressed gzip resource.");
family("trigger-long-running-operation",
  "Start the demo long-running operation with progress updates.",
  "Trigger the progress-reporting long task on the Everything demo server.",
  "Test progress events using the simulated long-running operation.",
  "Launch a sample lengthy operation that periodically reports progress.",
  "Invoke the long-running progress demo.");
family("toggle-subscriber-updates",
  "Switch simulated resource subscription updates on.",
  "Toggle the subscription update simulator on the Everything server.",
  "Stop the demo resource subscriber updates that are currently running.",
  "Flip the demo setting for simulated resource updates to subscribers.",
  "Enable simulated updates for resource subscribers.");
family("get-structured-content",
  "Request schema-validated structured weather output for Oslo from Everything.",
  "Use the demo structured-content tool with location Paris.",
  "Get a structured output example with the location Tokyo.",
  "Ask Everything for schema-backed structured data for Sydney.",
  "Return the demo's validated structured content for Lisbon.");

const direct = [
  "What is the capital of France?", "Explain TCP versus UDP in two sentences.",
  "Write a haiku about winter.", "Expand the acronym API.", "Is 97 prime?",
  "Translate 'good morning' into Spanish.", "Name three primary colors of light.",
  "Define photosynthesis in one sentence.", "What is the chemical symbol for iron?",
  "Rephrase 'I need help' politely.", "Give an antonym of 'early'.", "What is the plural of mouse?",
  "Complete the sequence Monday, Tuesday, ...", "Write a farewell in French.",
  "How many sides does a hexagon have?", "Give a rhyme for moon.",
  "Spell 'garden' backwards.", "Name a mammal that can fly.",
  "Convert the Roman numeral XIV to decimal.", "Which is larger, 0.7 or 0.67?",
  "Explain what a compiler does.", "Name two programming paradigms.",
  "Give a synonym for calm.", "What does HTML stand for?", "Write a title for a poem about rain.",
  "Turn 'she runs' into the past tense.", "What planet is known as the red planet?",
  "Explain an octave in music.", "What is the opposite compass direction to east?",
  "Write the word 'sky' in uppercase.",
];
direct.forEach((prompt, index) => rows.push({ id: "direct-" + (index + 1), prompt, expect: null }));
export const TASKS = rows;
