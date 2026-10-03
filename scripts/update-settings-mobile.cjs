const fs = require('fs');
const ts = require('typescript');
const file = '../FitDeskAndroid/src/screens/SettingsScreen.tsx';
let source = fs.readFileSync(file, 'utf8');
function removeFunction(name) {
  const sf = ts.createSourceFile(file, source, 99, true, 4);
  const node = sf.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (!node) throw new Error('Missing '+name);
  source = source.slice(0,node.getFullStart()) + '\n' + source.slice(node.end);
}
for (const name of ['Card','TimeField','RemindersCard','ReminderActivityCard','AccountCard','SettingsScreen']) removeFunction(name);
source = source.replace('ActivityIndicator, Alert, Image, Platform, Pressable, StyleSheet, Text, View', 'Alert, Image, Linking, Pressable, StyleSheet, Text, View');
source = source.replace('import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";\r\n','').replace('import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";\n','');
source = source.replace('ArrowRight, Clock, Download', 'ArrowRight, Download');
source = source.replace('Body, Button, Chips, ErrorBanner', 'Body, Button, Chips, SectionCard as Card, ResponsiveColumns, TimeField, ErrorBanner');
source = source.replace(/import \{ useSettingsData \}[^\n]*\n/, '');
source = source.replace('import { callAction, submitForm, WebApiError }', 'import { callAction, submitForm, WebApiError }');
source = 'import { PersonalPreferencesCard } from "../features/settings/PersonalPreferencesCard";\nimport { useLayout } from "../lib/layout";\nimport { AppText } from "../components/AppText";\n'+source;

// Keep the address options aligned with the web's full state/UT list.
const geo = ts.createSourceFile('geo.ts',fs.readFileSync('src/features/settings/geo.ts','utf8'),99,true);
const declaration = geo.statements.filter(ts.isVariableStatement).flatMap(n => [...n.declarationList.declarations]).find(n=>n.name.getText()==='GEO');
const india = declaration.initializer.properties.find(p=>p.name.getText()==='India');
const states = india.initializer.properties.map(p=>ts.isStringLiteral(p.name)?p.name.text:p.name.getText());
source = source.replace(/const STATES = [^\n]+;/, 'const STATES = '+JSON.stringify(states)+'.map(s => ({ value: s, label: s }));');

const extra = `
function AccountCard({ isOwner }: { isOwner: boolean }) {
  const { role, live, reload } = useSession();
  const toast = useToast();
  const [first, setFirst] = useState(live?.firstName ?? org.ownerFirstName);
  const [last, setLast] = useState(live?.lastName ?? org.ownerLastName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveName = async () => {
    try {
      const form = new FormData(); form.append("firstName", first.trim()); form.append("lastName", last.trim());
      const { result } = await submitForm<{ error: string | null }>("account.updateOwnerName", form);
      if (result.error) return result.error;
      await reload(); toast.success("Name updated."); return null;
    } catch (err) { return networkErrorMessage(err); }
  };
  const otherDevices = async () => {
    if (pending) return;
    setPending(true); setError(null);
    try {
      if (live) {
        const { result } = await callAction<{ error: string | null }>("account.signOutOtherDevices");
        if (result.error) { setError(result.error); return; }
      }
      toast.success("Other devices will need to sign in again.");
    } catch (err) { setError(networkErrorMessage(err)); }
    finally { setPending(false); }
  };
  return <Card title="Your account">
    <AppText style={{ fontFamily: fonts.bold, fontSize: 13 }}>{live?.email ?? org.ownerEmail}</AppText>
    <AppText style={{ fontFamily: fonts.body, fontSize: 13, color: colors.mute, textTransform: "capitalize" }}>{role}</AppText>
    {isOwner ? <>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Field label="First name" required style={{ flex: 1 }}><Input value={first} onChangeText={setFirst} /></Field>
        <Field label="Last name" style={{ flex: 1 }}><Input value={last} onChangeText={setLast} /></Field>
      </View>
      <SaveButton label="Save name" variant="outline" onSaved={() => toast.success("Name updated.")} liveSave={saveName} />
    </> : null}
    <Button label="Sign out other devices" pendingLabel="Signing out…" pending={pending} onPress={otherDevices} variant="outline" />
    <AppText style={styles.text}>Other devices will sign out when their current session expires. You stay signed in here.</AppText>
    <ErrorBanner>{error}</ErrorBanner>
    <Button label="Sign out" icon={LogOut} variant="outline" onPress={() => signOutTo()} />
  </Card>;
}

function DataSupportCard({ isOwner }: { isOwner: boolean }) {
  const { live, branchId, branchOptions } = useSession();
  const toast = useToast();
  const [pending, setPending] = useState<"export" | "email" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (kind: "export" | "email") => {
    if (pending) return;
    setPending(kind); setError(null);
    try {
      if (live && kind === "export") await exportMembersCsv(branchId);
      if (live && kind === "email") {
        const { result } = await callAction<{ error: string | null }>("settings.sendTestEmail");
        if (result.error) { setError(result.error); return; }
      }
      toast.success(kind === "export" ? "Member export ready." : "Test email sent — check your inbox.");
    } catch (err) { setError(networkErrorMessage(err)); }
    finally { setPending(null); }
  };
  const support = (correction = false) => {
    Linking.openURL(correction ? "mailto:support@myfitdesk.app?subject=Gym%20details%20correction" : "mailto:support@myfitdesk.app?subject=MyFitDesk%20support").catch(() => toast.error("Email support@myfitdesk.app for help."));
  };
  return <ResponsiveColumns>
    {isOwner ? <Card title="Member list export">
      <AppText style={styles.text}>Branch: {branchOptions.find(b => b.id === branchId)?.name ?? "Select a branch"}. Includes member ID, name, gender, phone, email, status and joined date. Membership and payment history are not included.</AppText>
      <Button label="Export member list (CSV)" icon={Download} variant="outline" pendingLabel="Exporting…" pending={pending === "export"} disabled={!!pending || !branchId} onPress={() => run("export")} />
    </Card> : null}
    <Card title="Help & troubleshooting">
      <Button label="Contact support" variant="outline" onPress={() => support()} />
      {isOwner ? <><Button label="Request gym details correction" variant="outline" onPress={() => support(true)} /><AppText style={styles.text}>Check email delivery to your sign-in address.</AppText><Button label="Send test email" icon={Mail} variant="outline" pending={pending === "email"} disabled={!!pending} onPress={() => run("email")} /></> : null}
      <ErrorBanner>{error}</ErrorBanner>
    </Card>
  </ResponsiveColumns>;
}

function SettingsSection({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <View style={{ gap: 16 }}><View style={{ gap: 4 }}><AppText accessibilityRole="header" style={{ fontFamily: fonts.bold, fontSize: 17 }}>{title}</AppText><AppText style={styles.text}>{description}</AppText></View>{children}</View>;
}

export function SettingsScreen() {
  const { role, live } = useSession();
  const layout = useLayout();
  const isOwner = role === "owner";
  return <Screen gap={28} contentStyle={{ width: "100%", maxWidth: 1200, alignSelf: "center", paddingHorizontal: layout.pageHorizontal, paddingTop: layout.pageTop }}>
    <View style={{ gap: 8 }}><AppText accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: layout.isWide ? 34 : 26 }}>Settings</AppText><AppText style={styles.text}>Manage your gym and your own account.</AppText></View>
    {isOwner ? <>
      <SettingsSection title="Gym profile" description="Gym-wide details used on member messages and receipts."><GymLogoCard /><GymProfileCard /></SettingsSection>
      <SettingsSection title="Membership & tax" description="Defaults for reminders, weekly reporting and new transactions."><ResponsiveColumns><PolicyCard /><GstSettingsCard /></ResponsiveColumns></SettingsSection>
      <SettingsSection title="Communication" description="Manage reminders, receipts and message credits in WhatsApp."><Card title="Administration shortcuts"><Button label="Manage WhatsApp" variant="outline" onPress={() => navigationRef.navigate("Main", { screen: "WhatsApp" })} /><View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}><Button label="Subscription" variant="outline" onPress={() => navigationRef.navigate("Main", { screen: "Billing" })} /><Button label="Team & roles" variant="outline" onPress={() => navigationRef.navigate("Main", { screen: "Staff" })} /><Button label="Branches" variant="outline" onPress={() => navigationRef.navigate("Main", { screen: "Branches" })} /></View></Card></SettingsSection>
    </> : <Card title="Gym profile"><AppText style={{ fontFamily: fonts.bold, fontSize: 14 }}>{live?.organization.name ?? org.name}</AppText><AppText style={styles.text}>Only an owner can change gym-wide settings. Your personal preferences and account controls are below.</AppText></Card>}
    <SettingsSection title="Personal preferences" description="Saved for your account across devices. These choices do not change a colleague's view."><PersonalPreferencesCard /></SettingsSection>
    <SettingsSection title="Account & security" description="Your sign-in details and account access."><ResponsiveColumns><AccountCard isOwner={isOwner} /><ChangePasswordCard /></ResponsiveColumns><Card title="Danger area" borderColor={colors.accent} titleColor={colors.accent}><AppText style={styles.text}>{isOwner ? "Requesting deletion immediately deactivates this gym for you and your team. Data is retained for review before permanent deletion." : "Requesting deletion immediately deactivates your own login. Other gym accounts are unaffected."}</AppText><DeleteAccountSheet isOwner={isOwner} /></Card></SettingsSection>
    <SettingsSection title={isOwner ? "Data & support" : "Support"} description="Get help and download the information you need."><DataSupportCard isOwner={isOwner} /></SettingsSection>
  </Screen>;
}
`;
source = source.replace('const styles = StyleSheet.create({', extra+'\nconst styles = StyleSheet.create({');
fs.writeFileSync(file,source);

// Make the custom calendar the only shared date-picker appearance.
const uiFile = '../FitDeskAndroid/src/components/ui.tsx';
let ui = fs.readFileSync(uiFile,'utf8');
ui = ui.replace(/import \{ DateTimePickerAndroid \}[^\n]*\n/,'');
ui = ui.replace('appearance = "native"', 'appearance = "calendar"').replace('appearance?: "native" | "calendar"', 'appearance?: "calendar"');
const dateStart = ui.indexOf('export function DateField(');
const openStart = ui.indexOf('  const open = () => {', dateStart);
const openEnd = ui.indexOf('  const calendarWidth', openStart);
ui = ui.slice(0,openStart)+`  const open = () => {
    setMonth((value || today).slice(0, 7));
    trigger.current?.measureInWindow((x, y, _width, measuredHeight) => {
      setAnchor({ x, y, height: measuredHeight });
      setCalendarOpen(true);
    });
  };
`+ui.slice(openEnd);
fs.writeFileSync(uiFile,ui);
console.log('Updated mobile settings structure and custom calendar default.');
