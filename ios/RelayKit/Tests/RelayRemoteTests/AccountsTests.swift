import Foundation
import Testing

@testable import RelayRemote

// Mirrors android/app/src/test/.../composer/logic/AccountsTest.kt.
struct AccountsTests {
    let usual = AgentAccount(provider: "claude", id: "default", label: "Personal", system: true, plan: "Max")
    let work = AgentAccount(provider: "claude", id: "work", label: "Work", plan: "Pro")
    var state: AgentAccounts {
        AgentAccounts(
            accounts: [usual, work, AgentAccount(provider: "codex", id: "default", label: "Codex")],
            inUse: ["claude": "default", "codex": "default"])
    }

    @Test func aThreadRunsOnTheAccountItPinned() {
        #expect(state.threadAccount("claude", pinned: "work") == "work")
    }

    @Test func aRemovedOrMissingPinFallsBackToTheAccountInUse() {
        #expect(state.threadAccount("claude", pinned: "gone") == "default")
        #expect(state.threadAccount("claude", pinned: nil) == "default")
    }

    @Test func agentsWithoutAccountsHaveNone() {
        #expect(state.threadAccount("opencode", pinned: "work") == nil)
        #expect(!state.several("opencode"))
    }

    @Test func onlyAgentsWithTwoOrMoreAccountsOfferAChoice() {
        #expect(state.several("claude"))
        #expect(!state.several("codex"))
    }

    @Test func aPickShowsUntilTheComputerSaysSomethingElse() {
        let pick = AccountPick(id: "work", over: "default")
        #expect(state.shownAccount("claude", pinned: nil, pick: pick) == "work")
        // The switch landed: the computer's word is the pick's.
        #expect(state.shownAccount("claude", pinned: "work", pick: pick) == "work")
        // Picked while it ran on Work, then switched back to Personal on the computer: the newer word wins.
        #expect(state.shownAccount("claude", pinned: "default", pick: AccountPick(id: "work", over: "work")) == "default")
    }

    @Test func aPickOfAnAccountThatWentAwayShowsTheComputers() {
        #expect(state.shownAccount("claude", pinned: nil, pick: AccountPick(id: "gone", over: "default")) == "default")
    }

    @Test func theHintNamesThePlanAndTheTightestLimitOrThatItsSignedOut() {
        #expect(accountHint(usual, leftPercent: 40) == "Max · 40% left")
        #expect(accountHint(work, leftPercent: nil) == "Pro")
        var out = work
        out.signedIn = false
        #expect(accountHint(out, leftPercent: 40) == "Signed out")
    }

    @Test func readsTheDesktopsList() throws {
        let json = #"{"accounts":[{"provider":"claude","id":"default","label":"Personal","system":true,"signedIn":true,"plan":"Max"}],"inUse":{"claude":"default"},"signingIn":null,"signInError":null}"#
        let listed = try JSONDecoder().decode(AgentAccounts.self, from: Data(json.utf8))
        #expect(listed.of("claude").map(\.id) == ["default"])
        #expect(listed.inUse["claude"] == "default")
    }
}
