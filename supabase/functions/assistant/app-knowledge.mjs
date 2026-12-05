/*
 * app-knowledge.mjs — the application, in the words its own screens use.
 *
 * WHY THIS FILE EXISTS. `help-corpus.mjs` is generated from the education model and covers the
 * shop's day: selling, credit, stock, purchases, payments, reports, reminders, staff. It does
 * not cover the rest of the product — returns, invoices, stock adjustments, catalogue and units,
 * daily cash, finance, the employee roster and its branches, co-owners, the marketplace and its
 * orders and visits, notifications, the assistant itself, search, settings, offline use.
 *
 * A question the assistant cannot answer is a feature the person believes does not exist. So
 * every module below carries what it is, where it lives, the order of the buttons for the jobs
 * people actually do, and what the app deliberately does not do. Entries use the same shape as
 * the generated corpus, so `help_topic` filters and ranks them with the same permission rule —
 * an employee is never taught a screen they cannot open.
 *
 * NOT DUPLICATED FROM THE CORPUS. When a topic already exists there (selling, collecting credit,
 * stock in, reports, reminders) it is not repeated here; this file is the rest of the product.
 * `route` is relative to the shell (`/sales`, not `/admin/sales`), exactly like the corpus.
 */

export default [
  // ── Sales ────────────────────────────────────────────────────────────────────────────────────
  {
    kind: "workflow",
    title: "Making a sale without a customer",
    body: "A walk-in sale needs no name and no account. It is recorded on its own and never becomes anyone's credit.",
    steps: [
      "From Home or Sales, choose New Sale.",
      "Leave the customer as Walk-in / Cash.",
      "Add the items, choose Cash, and complete the sale.",
    ],
    requires: "sales.view",
    route: "/sales/new",
  },
  {
    kind: "workflow",
    title: "Scanning an item into a sale",
    body: "The camera reads the barcode and puts the item on the bill, so nobody types a long code at the counter.",
    steps: [
      "Open New Sale and tap the scan button.",
      "Point the camera at the barcode until the item appears.",
      "Set the quantity and continue; a code the app does not know is reported, not guessed.",
    ],
    requires: "sales.view",
    route: "/sales/new",
  },
  {
    kind: "workflow",
    title: "Giving a customer part cash and part credit",
    body: "A partial payment records what was paid now and puts only the rest on the customer's account.",
    steps: [
      "In New Sale, add the items and choose the customer.",
      "Choose Partial, write the amount received now, and set the due date for the rest.",
      "Complete the sale. The customer's balance rises by the unpaid part only.",
    ],
    requires: "sales.view",
    route: "/sales/new",
  },
  {
    kind: "workflow",
    title: "Returning or exchanging an item",
    body: "A return is recorded against the bill it came from, so sales, stock and the customer's balance all move back together.",
    steps: [
      "Open the sale from Sales.",
      "Choose Return and tick the lines and quantities coming back.",
      "Confirm. Stock goes back up and the refund is recorded against that same bill.",
    ],
    requires: "sales.view",
    route: "/sales",
  },
  {
    kind: "screen",
    title: "Sale drafts",
    body: "Carts that were set aside before the customer was ready.",
    steps: [
      "Open Sales and choose the drafts view.",
      "A draft keeps its items and customer until it is completed or removed.",
      "Only the person who started it should rely on it; completing it makes a real bill.",
    ],
    requires: "sales.view",
    route: "/sales",
  },
  {
    kind: "screen",
    title: "Invoices",
    body: "A bill sent to a business customer: the sale is the record, the invoice is the paper.",
    steps: [
      "Open Invoices from the sales area.",
      "New Invoice takes the same items and customer as a sale.",
      "Print or share the invoice; its settings hold your business name, logo and terms.",
    ],
    requires: "sales.view",
    route: "/invoices",
  },
  {
    kind: "faq",
    title: "Does a credit sale count in today's sales?",
    body: "Yes. A credit sale counts in sales on the day it was made; the money arrives later when the customer pays.",
    steps: [],
    requires: null,
    route: "/sales",
  },
  {
    kind: "faq",
    title: "Does recording a payment change sales?",
    body: "No. A payment reduces what the customer owes. It is not a sale and does not change the sales total.",
    steps: [],
    requires: null,
    route: "/payments",
  },

  // ── Customers and credit ───────────────────────────────────────────────────────────────────
  {
    kind: "workflow",
    title: "Adding a customer",
    body: "A customer is a name and a phone, with a credit limit and a due date when you sell on credit.",
    steps: [
      "Open Customers and choose New Customer.",
      "Write the name, phone and any opening balance.",
      "Set the credit limit if this customer may take goods on credit.",
    ],
    requires: "customers.view",
    route: "/customers/new",
  },
  {
    kind: "screen",
    title: "Outstanding credit",
    body: "Every customer who still owes something, biggest or oldest first.",
    steps: [
      "Open Customers and choose Outstanding.",
      "The amount beside a name is the balance left, not the original bill.",
      "Open a name to record a payment or see the bills behind it.",
    ],
    requires: "customers.view",
    route: "/customers/outstanding",
  },
  {
    kind: "screen",
    title: "Payment reminders",
    body: "The app names who is late and offers the reminder, so a follow-up is a decision rather than a search.",
    steps: [
      "Open Customers and choose Reminders.",
      "Pick a customer or send the payment reminder in bulk.",
      "The reminder history keeps what was sent and when.",
    ],
    requires: "customers.view",
    route: "/customers/reminders",
  },
  {
    kind: "feature",
    title: "Credit limits and credit requests",
    body: "A credit limit caps what one customer may owe. A credit request is a customer asking for more, which the owner approves or refuses.",
    steps: [
      "Open Customers and choose Credit Requests.",
      "Each request shows the customer, the balance and the limit asked for.",
      "Approve or refuse; the customer's limit changes only on approval.",
    ],
    requires: "customers.view",
    route: "/customers/credit-requests",
  },
  {
    kind: "faq",
    title: "Where do I see one customer's whole history?",
    body: "Open the customer's account: it holds every purchase, every payment, the balance and the reminders sent.",
    steps: [],
    requires: "customers.view",
    route: "/customers",
  },

  // ── Inventory ───────────────────────────────────────────────────────────────────────────────
  {
    kind: "workflow",
    title: "Adding a product",
    body: "A product is what you sell. Its first stock is recorded as an opening purchase, so the count and the supplier's bill agree.",
    steps: [
      "Open Inventory and choose New Product.",
      "Write the name, category, unit and selling price, and the cost you paid.",
      "Enter the opening quantity and the supplier; saving records that first delivery as a purchase.",
    ],
    requires: "products.view",
    route: "/inventory/new",
  },
  {
    kind: "workflow",
    title: "Adjusting stock for damage or a count",
    body: "An adjustment changes the count without pretending something was sold or bought, and it keeps the reason.",
    steps: [
      "Open the product from Inventory.",
      "Choose Adjust Stock and write the counted quantity.",
      "Pick the reason — damage, expiry, count correction — and save; the movement is recorded with your name and the time.",
    ],
    requires: "products.view",
    route: "/products",
  },
  {
    kind: "screen",
    title: "Stock movements",
    body: "Every change to a product's count: purchases in, sales out, adjustments and returns.",
    steps: [
      "Open Inventory and choose Movements.",
      "Each line says what moved, how much, why and who recorded it.",
      "Filter by product or branch to answer where the count went.",
    ],
    requires: "products.view",
    route: "/inventory/movements",
  },
  {
    kind: "screen",
    title: "Reorder suggestions",
    body: "What is at or below its low-stock level, with how much has been going out.",
    steps: [
      "Open Inventory and choose Reorder.",
      "A product appears when its count reaches the low-stock level you set.",
      "Use the suggestion to record the purchase; the count then rises through that bill.",
    ],
    requires: "products.view",
    route: "/inventory/reorder",
  },
  {
    kind: "screen",
    title: "Catalogue, categories and units",
    body: "The shape of the catalogue: what you sell, how it is grouped and how it is measured.",
    steps: [
      "Catalogue lists every product with its category and price.",
      "Categories group products for reports and browsing.",
      "Units are how quantities are measured — piece, kilogram, litre, pack.",
    ],
    requires: "products.view",
    route: "/inventory/catalogue",
  },
  {
    kind: "screen",
    title: "Barcodes",
    body: "A barcode for a product so the counter can scan instead of type.",
    steps: [
      "Open Inventory and choose Barcodes.",
      "Pick the product and generate its label.",
      "Print or save the label; scanning it in a sale finds the same product.",
    ],
    requires: "products.view",
    route: "/inventory/barcodes",
  },
  {
    kind: "faq",
    title: "What is stock value?",
    body: "Stock value is the cost of what is on the shelf, not the price it will sell for. It is what the stock is worth to the shop today.",
    steps: [],
    requires: "products.view",
    route: "/inventory/stockvalues",
  },

  // ── Purchases and suppliers ─────────────────────────────────────────────────────────────────
  {
    kind: "workflow",
    title: "Paying a supplier",
    body: "A purchase bill raises what you owe that supplier; a supplier payment lowers it.",
    steps: [
      "Open Purchases and choose Supplier Payments.",
      "Pick the supplier and the bill you are paying.",
      "Write the amount; the payable drops by that amount and the cash statement records it.",
    ],
    requires: "purchases.view",
    route: "/purchases/payments",
  },
  {
    kind: "screen",
    title: "Payables",
    body: "The supplier bills that are still open, and how old each one is.",
    steps: [
      "Open Purchases and choose Payables.",
      "Each line names the supplier, the bill and what is left.",
      "Paying from a line records the payment against that bill.",
    ],
    requires: "purchases.view",
    route: "/purchases/payables",
  },
  {
    kind: "screen",
    title: "Suppliers",
    body: "The companies your stock comes from, with purchases and payments on one page.",
    steps: [
      "Open Suppliers and pick a company.",
      "The page holds its bills, its payments and the balance you owe.",
      "Add a supplier before recording its first purchase.",
    ],
    requires: "companies.view",
    route: "/companies",
  },

  // ── Money and finance ───────────────────────────────────────────────────────────────────────
  {
    kind: "screen",
    title: "Money statement",
    body: "Money in and money out, in one list: customer payments, supplier payments, expenses and drawings.",
    steps: [
      "Open Finance and choose the money statement.",
      "The period at the top decides every figure below.",
      "Each line names the party, the kind and the amount.",
    ],
    requires: "payments.view",
    route: "/settings/hub/finance/money",
  },
  {
    kind: "workflow",
    title: "Recording an expense, income or drawing",
    body: "Money that is not a sale or a payment has its own entry, with a category so the reports can group it.",
    steps: [
      "Open Finance and choose Record Money.",
      "Pick Expense, Income or Drawing, then the amount, date and category.",
      "Save; net profit uses expenses, while drawings are tracked separately and are not subtracted.",
    ],
    requires: "payments.view",
    route: "/settings/hub/finance/record",
  },
  {
    kind: "feature",
    title: "Recurring money entries",
    body: "Rent, a salary or a bill that repeats can be written once and posted when it falls due.",
    steps: [
      "Open Finance and add a repeating entry with its day and amount.",
      "When the money screen opens, the due entry is written and the owner is told.",
      "Each posting keeps its own date and amount, so old months stay correct.",
    ],
    requires: "payments.view",
    route: "/settings/hub/finance",
  },
  {
    kind: "screen",
    title: "Daily cash",
    body: "The cash the shop holds: what came in, what went out, and the closing count.",
    steps: [
      "Open Payments and choose Daily Cash.",
      "Record the opening and closing cash for the day.",
      "The difference is the day's cash movement; a record can be opened to see its detail.",
    ],
    requires: "payments.view",
    route: "/payments/daily-cash",
  },
  {
    kind: "faq",
    title: "What is the difference between profit and net profit?",
    body: "Profit on the Profit report is sales revenue minus the cost of the goods sold. Net profit on Finance also subtracts the expenses recorded there. Drawings are not part of either.",
    steps: [],
    requires: "reports.view",
    route: "/reports/profit",
  },
  {
    kind: "faq",
    title: "What happens when a sold item has no recorded cost?",
    body: "The profit report leaves that line out and says the profit is at least that much. A missing cost is never treated as zero.",
    steps: [],
    requires: "reports.view",
    route: "/reports/profit",
  },

  // ── Reports ─────────────────────────────────────────────────────────────────────────────────
  {
    kind: "screen",
    title: "Reports directory",
    body: "Every report the app can produce, grouped by the question it answers.",
    steps: [
      "Open Reports and choose the directory.",
      "Sales, profit, stock and credit reports each start from a period.",
      "The profit report is the one that separates revenue, cost and margin.",
    ],
    requires: "reports.view",
    route: "/reports/directory",
  },
  {
    kind: "faq",
    title: "Which period does a report use?",
    body: "Whatever period is selected at the top. A question that names no period means today for daily figures and this month for money and purchases.",
    steps: [],
    requires: "reports.view",
    route: "/reports",
  },

  // ── Staff, roles and branches ───────────────────────────────────────────────────────────────
  {
    kind: "workflow",
    title: "Adding an employee",
    body: "An employee is a person you invite, placed in a branch with a role that decides what they can open.",
    steps: [
      "Open Team and choose Add Employee.",
      "Write the name and phone, choose the branch and the role.",
      "Send the invitation; the person appears as Invited until they sign in.",
    ],
    requires: "employees.view",
    route: "/employees/new",
  },
  {
    kind: "feature",
    title: "Roles and access",
    body: "A role is a list of permissions. The owner decides what each role may see and do, and the app enforces it on the server.",
    steps: [
      "Open Roles and access.",
      "Create a role or edit one, then tick the permissions it holds.",
      "Assign the role to a person; they see only the screens it allows.",
    ],
    requires: "employees.manage",
    route: "/settings/roles",
  },
  {
    kind: "feature",
    title: "Branch placement",
    body: "A branch is a shop of its own: its own stock, sales and team. A person placed in a branch works there; the owner may work in every branch.",
    steps: [
      "Switch the branch from the branch selector before working.",
      "The Team screen lists only that branch's people, and the visit officer picker offers only them.",
      "The owner's branch card counts only the people placed there.",
    ],
    requires: "employees.view",
    route: "/settings/hub/branches",
  },
  {
    kind: "faq",
    title: "Why does Team show fewer people than the business has?",
    body: "Because it shows the branch you are working in. Switch the branch to see that branch's team; the owner's own business-wide view is the people hub.",
    steps: [],
    requires: "employees.view",
    route: "/employees",
  },
  {
    kind: "screen",
    title: "Employee performance",
    body: "One person's sales, customers and revenue, for the branch they worked in.",
    steps: [
      "Open the employee from Team.",
      "Choose Performance.",
      "The lines are per branch; totals are the sum of those lines.",
    ],
    requires: "employees.view",
    route: "/employees",
  },
  {
    kind: "feature",
    title: "Co-owners and ownership transfer",
    body: "A co-owner is a second owner limited to chosen branches. Ownership transfer moves the shop to another account, with approval.",
    steps: [
      "Open People and choose Co-owners to add one.",
      "Choose the branches and the access the co-owner holds.",
      "Ownership transfer is a separate, confirmed action; it is never a side effect of adding a co-owner.",
    ],
    requires: "employees.view",
    route: "/settings/hub/people/co-owners",
  },
  {
    kind: "faq",
    title: "Can an employee see the owner's money?",
    body: "Only if their role carries the permission. Cost, profit, payments and reports are separate permissions, and the server refuses them without it.",
    steps: [],
    requires: null,
    route: "/settings/roles",
  },

  // ── Marketplace: farmers, orders and visits ─────────────────────────────────────────────────
  {
    kind: "feature",
    title: "Messages from farmers",
    body: "A linked farmer can write to the shop from the farmer app. The conversation is the thread; each order and visit inside it is its own card.",
    steps: [
      "Open Messages and pick the farmer.",
      "Reply in the thread; the farmer sees it in the farmer app.",
      "An order or a visit opens its card, where Accept, Reject, Schedule or the status buttons live.",
    ],
    requires: null,
    route: "/messages",
  },
  {
    kind: "workflow",
    title: "Answering a farmer's products request",
    body: "A farmer asks for products on credit; the dealer sees the lines, the payment type and the delivery choice, then accepts or rejects.",
    steps: [
      "Open Messages and the farmer's order card.",
      "Read the lines, total, payment type and delivery option.",
      "Choose Accept or Reject; the farmer is told and the request keeps its decision.",
    ],
    requires: null,
    route: "/messages",
  },
  {
    kind: "workflow",
    title: "Scheduling a field visit for an employee",
    body: "A visit request is answered with a time and a person from that branch. The person is told in their own notifications and on their Visits screen.",
    steps: [
      "Open the visit card in the farmer's thread.",
      "Choose Schedule, then the day and time.",
      "Pick the officer from the branch's roster and save; the officer receives the visit and a push.",
    ],
    requires: null,
    route: "/messages",
  },
  {
    kind: "screen",
    title: "My visits (employee)",
    body: "The visits the owner booked for this employee, with the two actions the server authorises for them.",
    steps: [
      "Open Visits from the employee's dashboard or More.",
      "A scheduled visit offers Start Visit; an in-progress visit offers Complete Visit.",
      "Each change is written to the visit's timeline, and the owner and farmer are told.",
    ],
    requires: null,
    route: "/visits",
  },
  {
    kind: "faq",
    title: "Can an employee see another officer's visits?",
    body: "No. The Visits screen asks the database for the rows assigned to the caller, so guessing an id does not open somebody else's visit.",
    steps: [],
    requires: null,
    route: "/visits",
  },

  // ── Notifications ───────────────────────────────────────────────────────────────────────────
  {
    kind: "feature",
    title: "Notifications",
    body: "Every event a person was told about, kept permanently. Opening one marks it read; nothing in the app deletes it.",
    steps: [
      "Open Notifications from the bell or More.",
      "Tap a row to open the sale, product, customer, message or visit it is about.",
      "Mark all read changes the badge, never the history.",
    ],
    requires: null,
    route: "/notifications",
  },
  {
    kind: "feature",
    title: "Push delivery",
    body: "A phone is registered to its signed-in account. One event produces one push; a reinstalled app's old token is retired.",
    steps: [
      "Allow notifications when the phone asks.",
      "Open Notification delivery to see this account's registered devices.",
      "Signing out unregisters the device; a new phone registers when it signs in.",
    ],
    requires: null,
    route: "/notifications/delivery",
  },
  {
    kind: "faq",
    title: "Why did a message ring more than once?",
    body: "It no longer should. Rows for separate messages stay in the list, but a second push with the same title and destination inside ninety seconds is skipped, so one burst rings once.",
    steps: [],
    requires: null,
    route: "/notifications",
  },
  {
    kind: "faq",
    title: "Does marking read delete a notification?",
    body: "No. Marking read is a status change only. The row stays in the history permanently.",
    steps: [],
    requires: null,
    route: "/notifications",
  },

  // ── Assistant ───────────────────────────────────────────────────────────────────────────────
  {
    kind: "feature",
    title: "The assistant",
    body: "A shop assistant inside the app: it reads the figures your account may see, explains a screen, and can prepare a money draft for you to send.",
    steps: [
      "Open Assistant from the dashboard or More.",
      "Ask in English or Urdu, by typing or by voice.",
      "A figure always comes from the app's own data, never from a guess; a screen link opens the record it named.",
    ],
    requires: null,
    route: "/assistant",
  },
  {
    kind: "faq",
    title: "Does the assistant keep my conversation?",
    body: "For this app session, yes: the chat stays while you move around the app. It is cleared when the app is fully closed, and the server keeps no transcript.",
    steps: [],
    requires: null,
    route: "/assistant",
  },
  {
    kind: "faq",
    title: "Can the assistant change stock or record money by itself?",
    body: "No. It can prepare a draft for you to confirm and send, and it never writes money, stock or a payment on its own.",
    steps: [],
    requires: null,
    route: "/assistant",
  },

  // ── Settings, search, offline ───────────────────────────────────────────────────────────────
  {
    kind: "feature",
    title: "Language, theme and text size",
    body: "The whole app follows the language and appearance chosen in Preferences, including right-to-left layout for Urdu.",
    steps: [
      "Open Settings and choose Preferences.",
      "Pick English or Urdu, and light or dark.",
      "The change applies across the app, not only the current screen.",
    ],
    requires: null,
    route: "/settings/preferences",
  },
  {
    kind: "feature",
    title: "PIN and security",
    body: "A PIN locks the app on this phone. It is a local lock on top of the signed-in account, not a replacement for the account password.",
    steps: [
      "Open Settings and choose Security.",
      "Set or change the PIN.",
      "Forgot PIN starts the account recovery path; a wrong PIN never exposes the shop's data.",
    ],
    requires: null,
    route: "/settings/security",
  },
  {
    kind: "screen",
    title: "Business profile",
    body: "The shop's own name, address, phone and logo, used on bills and invoices.",
    steps: [
      "Open Settings and choose Business profile.",
      "Edit the details and save.",
      "New bills and invoices use the saved values.",
    ],
    requires: null,
    route: "/settings/business",
  },
  {
    kind: "feature",
    title: "Search",
    body: "One search for customers, products, sales and people, with filters for the rest.",
    steps: [
      "Open Search from the dashboard or the header.",
      "Type a name, a phone, a product or a bill number.",
      "Filters narrow by kind, date or person.",
    ],
    requires: null,
    route: "/search",
  },
  {
    kind: "faq",
    title: "What happens when the phone loses the network?",
    body: "Offline, screens that were already loaded keep their last data. A write that needs the server waits or reports that it could not be saved; it is never shown as saved when it was not.",
    steps: [],
    requires: null,
    route: "/dashboard",
  },
  {
    kind: "faq",
    title: "Is anything deleted when I switch branch?",
    body: "No. Switching branch changes what the screens read, not what is stored. Sales, stock, people and history stay with the branch they belong to.",
    steps: [],
    requires: null,
    route: "/dashboard",
  },
];
