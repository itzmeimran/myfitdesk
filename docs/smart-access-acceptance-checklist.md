# Smart Access device acceptance checklist

Dev device: `NYU7252101091` (`ZAM70-NF24HA-Ver3.3.11`). Record the member/device PIN, date, result and evidence for each completed run. A checked box means it was observed on the physical device, not inferred from a database or code check.

- [x] 1. Created new user with successful face enrollment and correct expiry date.
- [x] 2. Create a new user with fingerprint enrollment. PIN 149: the device showed the fingerprint attached on 27 Oct 2026; the verified installation command and MyFitDesk credential state both succeeded. The owner reported successful device verification. Physical door unlocking remains untested because no lock is connected to this test terminal.
- [ ] 3. Extend an existing member's membership and verify that device expiry date updates.
- [ ] 4. Assign or update member enrollment ID and verify expiry date synchronization.
- [ ] 5. Freeze a member's membership and check whether gym entry is blocked.
- [ ] 6. Delete a member and verify access is blocked without deleting unrelated attendance, payment or membership history.
- [ ] 7. Check whether an expired member can enter the gym.
- [ ] 8. Check whether a member can enter the gym on their membership expiry date.
- [ ] 9. Enroll a member with both face and fingerprint, and verify both authentication methods work.
- [ ] 10. Renew an already expired member and confirm gym access is restored.
- [ ] 11. Change a member's membership plan and verify the new expiry date updates on the device.
- [ ] 12. Unfreeze a member and confirm gym access is restored based on remaining validity.
- [ ] 13. Change a member's name, phone number or photo and check whether the changes sync without creating duplicates.
- [ ] 14. Attempt to enroll the same member twice using the same enrollment ID (edge case).
- [ ] 15. Attempt to register two different members using the same face or fingerprint (edge case). **Fingerprint known failure:** the owner enrolled the same finger for different users. Keep new fingerprint enrollment paused until a proven one-to-many check rejects the second member before the template is installed. Test face separately, then confirm the original member still verifies and the second member has no usable duplicate credential.
- [ ] 16. Create a member without a membership or with an invalid expiry date (edge case).
- [ ] 17. Check entry at 11:59 PM on the expiry date and 12:01 AM the next day (edge case).
- [ ] 18. Attempt entry by fingerprint when face access is blocked, and vice versa (edge case).
- [ ] 19. Freeze a member whose membership has already expired and then unfreeze them (edge case).
- [ ] 20. Delete a member while their device enrollment is still pending (edge case).
- [ ] 21. Change an enrollment ID after face/fingerprint registration and verify old credentials cannot bypass access rules (edge case).
- [ ] 22. Check whether one gym's member enrollment ID conflicts with another gym's device or member (edge case).
- [ ] 23. Disconnect device Wi-Fi and verify what happens when an expired or frozen member tries to enter (edge case).
- [ ] 24. Change membership expiry in MyFitDesk while the device is offline; reconnect and verify latest expiry syncs (edge case).
- [ ] 25. Simultaneously renew and freeze the same member; verify the final access state is correct (edge case).
- [ ] 26. Simulate duplicate attendance events and confirm only one attendance record is saved (edge case).
- [ ] 27. Check whether attendance is recorded correctly when a valid member enters the gym.
- [ ] 28. Check if rejected access attempts are logged with the correct reason (expired, frozen, deleted).
- [ ] 29. Check whether door or turnstile unlocks only for approved members and locks again after the configured duration.
- [ ] 30. Test access after device restart or power failure; verify credentials and expiry policies remain intact (edge case).
- [ ] 31. Test renewal when the member's old expiry command is still pending in the device queue (edge case).
- [ ] 32. Test incorrect device date/time and timezone to ensure membership expiry is enforced correctly (edge case).
- [ ] 33. From an idle device, request face enrollment and fingerprint enrollment separately. Record button-to-device-prompt time for each; confirm neither has the reported 6–10 second idle delay after the relay wake-up version is deployed.
- [ ] 34. Renew an expired member with cash. Confirm MyFitDesk creates the new period, the terminal User Mgt start/end dates match it, and the member can enter afterward. Record the member code and PIN.
- [ ] 35. Edit a membership start or expiry date in MyFitDesk. Confirm the terminal dates update without removing that user's face, fingerprint, card or password, or another user's credentials.

## Current gates and evidence

- The first face enrollment and its expiry date are owner-confirmed. PIN 148's face verified on 26 October 2026. The exact member/date pair for item 1 should be recorded before relying on it as renewal evidence. No lock is connected to this test terminal, so physical door unlocking is not established.
- PIN 148 face re-enrollment completed on 27 Oct 2026. The owner confirmed the device recognized their face. A separate save acknowledgment and door-unlock result have not been recorded for this repeat attempt.
- PIN 149 fingerprint re-enrollment received a successful device save acknowledgment at 4:25:42 pm IST on 27 Oct 2026. Its physical door result is pending owner confirmation.
- The owner reported that the same finger can be enrolled for two different users. Item 15 therefore fails today. The AC Push hand-back installs a captured fingerprint under the requested PIN without a one-to-many identity match. No code, database or device setting has yet been verified to reject that duplicate. A template hash is not a biometric match. Keep this as a product-readiness blocker until a compatible matcher or a proven device-side duplicate check rejects the second user before installation.
- On 27 Oct 2026 the owner chose to pause new fingerprint enrollments on the dev device. Migration 0147 and its exact-device pause were applied to dev; 5/5 verification checks and a real queue rejection probe passed. Previously saved fingerprints still need their normal door checks. This is containment, not a passed duplicate-prevention test; item 15 remains open.
- **Duplicate-fingerprint implementation dependency (27 Oct):** AC Push uploads the captured `templatev10` and MyFitDesk hands it back under the requested PIN. The current firmware has not shown a push command that asks its matcher whether the capture belongs to another PIN. A complete fix needs either a verified device-side duplicate check that runs before save, or a vendor-supported matcher compatible with this firmware's fingerprint templates and a secure way to compare against all enrolled identities. The fingerprint pause must remain until that route is proven on the physical device. Do not use byte equality, a hash, or the device's successful save acknowledgment as proof of biometric uniqueness.
- **Face duplicate test for the owner:** use an existing test face that already verifies on its original PIN and a separate disposable test member/PIN. Try remote face enrollment for the second PIN. Record the second PIN, the exact terminal message, and the MyFitDesk result. Then scan once for entry and record which PIN the terminal recognizes; check that the original PIN still verifies. If the second enrollment succeeds or it recognizes the second PIN, item 15 fails for face too. Keep the test isolated; do not delete or overwrite the original member's saved face.
- GS96938A was added on 27 Oct 2026 with MyFitDesk membership dates 27 Oct–27 Nov 2026. The owner initially saw 27 Oct for both dates in terminal User Mgt and the terminal reported "Expired user" while moving from face to fingerprint. The Add Member flow now queues device enrollment after the membership sale. A later scoped date command succeeded; User Mgt showed 27 Nov, and both face and fingerprint verified afterward. A fresh Add Member end-to-end run is still needed for item 9.
- Dev migrations 0140, 0141, 0143, 0144 and 0145 were applied on 27 October 2026. The first PIN 149 capture failed to install because the fingerprint `installing` status violated a database constraint; 0143 corrected it. Migration 0144 allows a retry for an already confirmed device member. Migration 0145 publishes credential status changes for the live panel.
- Migration 0146 is applied to dev and its verification passed 5/5 on 27 Oct 2026. PIN 148 has only a saved face; its scoped date write preserved face verification. GS96938A's scoped write preserved face and fingerprint verification. The owner directed enabling automatic dates now and testing card/password later.
- The owner authorized the PIN 148 scoped trial on 27 Oct 2026. Its one `set_validity` command succeeded (`Return=0`), and the device confirmed the 26 Oct–27 Nov window at revision 2. The owner reported that User Mgt showed the correct dates and the face verified after the write. A PIN 148 attendance event arrived after the command. No lock is connected to this test terminal, so door unlocking remains unverified.
- The owner confirmed GS96938A's face and fingerprint both verified before a second scoped trial. The one GS96938A `set_validity` command succeeded (`Return=0`) at revision 2 on 27 Oct 2026, and the owner saw 27 Nov in User Mgt. The owner then confirmed that **both face and fingerprint verified after the write**. This passes the face/fingerprint preservation portion for this firmware. No test user with a saved RFID card and password is available on this terminal; those acceptance checks remain open.
- The app's direct relay wake-up code is pushed to `dev` (`89ab3e9`), and Worker version `0b0926a5-aea3-437d-93d6-294997e57d30` was deployed to `push.myfitdesk.app` on 27 Oct 2026. The 46 focused relay checks passed; an unsigned signal request received 404. Item 33 still needs a physical timing result. Fingerprint enrollment is paused, so its timing must be checked after the duplicate-identity safeguard is ready.
- After that deployment, the owner reported that a PIN 148 face re-enrollment prompted immediately. The command was sent 2.7 seconds after it was created and succeeded. This is encouraging but is not an exact button-to-prompt measurement. Fingerprint timing was deferred by the owner; migration 0148 prepares an unarmed, one-use GS96938A re-enrollment exception while the device-wide pause remains active.
- On 27 Oct 2026 the exact dev firmware date gate was enabled at the owner's direction. The two held cash renewal date commands (GS64676A through 26 Nov and GS88823A through 27 Nov) succeeded, and all present linked users' confirmed windows matched the current membership windows (5/5 checks). Items 3–5, 7–8, 10–12, 17, 19, 23–25, 30–32 and 34–35 are now testable, but stay unchecked until their specific terminal/door evidence is recorded. Card/password preservation remains a final acceptance check.
- Item 6 and the device-removal side of items 20–21 need the exact-firmware scoped-removal gate and before/after inventory proof. The gate is currently closed.
- Item 28 is not yet a passed product behavior: rejected door events are counted by code but are not stored as per-member attendance. Verify the requirement and implement a privacy-scoped rejection log before marking it complete.
- Keep test members isolated. Device "Verified" results do not close door-entry or unlock cases while this test terminal has no connected lock. A physical access result is required for every door-entry item, including offline and midnight boundaries.
