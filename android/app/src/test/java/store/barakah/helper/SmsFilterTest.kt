package store.barakah.helper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SmsFilterTest {
    private val cashIn =
        "Cash In Tk 1,500.00 to 01811111111 successful. Fee Tk 0.00. Balance Tk 48,500.00. TrxID 9AB12CD3EF"

    @Test
    fun knowsWhoToListenTo() {
        assertEquals("bkash", SmsFilter.groupOf("bKash"))
        assertEquals("nagad", SmsFilter.groupOf("NAGAD"))
        assertEquals("rocket", SmsFilter.groupOf("16216"))
        assertEquals("rocket", SmsFilter.groupOf("DBBL-Rocket"))
        assertEquals("gp", SmsFilter.groupOf("GP"))
        assertEquals("gp", SmsFilter.groupOf("Grameenphone"))
        assertEquals("robi", SmsFilter.groupOf("Airtel"))
        assertEquals("banglalink", SmsFilter.groupOf("Banglalink"))
        assertEquals("teletalk", SmsFilter.groupOf("TeleTalk"))
        // A person, a bank, a shop: nobody the app listens to.
        assertNull(SmsFilter.groupOf("+8801712345678"))
        assertNull(SmsFilter.groupOf("BRAC BANK"))
        assertNull(SmsFilter.groupOf("Daraz"))
        assertNull(SmsFilter.groupOf(""))
    }

    @Test
    fun sendsTransactionMessagesAndNothingElse() {
        assertEquals(Decision.FORWARD, SmsFilter.decide("bKash", cashIn))
        assertEquals(Decision.FORWARD, SmsFilter.decide("NAGAD", "Cash Out Received. Amount: Tk 2000 TxnID: 71ABCDEF"))
        assertEquals(Decision.NOT_LISTED, SmsFilter.decide("+8801712345678", cashIn))
        assertEquals(Decision.NOT_LISTED, SmsFilter.decide("BRAC BANK", "Tk 500 debited"))
        // Operators: a recharge confirmation goes, an offer does not.
        assertEquals(Decision.FORWARD, SmsFilter.decide("GP", "Recharge Tk 50 to 01712345678 successful."))
        assertEquals(Decision.FORWARD, SmsFilter.decide("Robi", "০১৮১১১১১১১১ নম্বরে ৫০ টাকা রিচার্জ সফল হয়েছে"))
        assertEquals(Decision.NOT_RECHARGE, SmsFilter.decide("GP", "1GB at Tk 38! Dial *121*3838#"))
    }

    @Test
    fun neverLetsASecretCodeLeaveThePhone() {
        val secrets = listOf(
            "Your bKash verification code is 123456. Never share your PIN or code with anyone.",
            "123456 is your OTP for Nagad. Valid for 2 minutes.",
            "Your one-time password is 482913",
            "Security code: 5521",
            "Do not share this code: 7788",
            "আপনার বিকাশ ভেরিফিকেশন কোড 123456। কোডটি কাউকে দিবেন না।",
            "আপনার ওটিপি 4455",
            "পিন কাউকে বলবেন না",
        )
        for (text in secrets) {
            assertEquals(text, Decision.OTP, SmsFilter.decide("bKash", text))
            assertEquals(text, Decision.OTP, SmsFilter.decide("GP", text))
            // Even a sender the owner added by hand.
            assertEquals(text, Decision.OTP, SmsFilter.decide("MyBank", text, extraSenders = setOf("mybank")))
        }
    }

    @Test
    fun followsTheOwnersChoices() {
        assertEquals(Decision.SWITCHED_OFF, SmsFilter.decide("bKash", cashIn, switchedOff = setOf("bkash")))
        assertEquals(Decision.FORWARD, SmsFilter.decide("NAGAD", cashIn, switchedOff = setOf("bkash")))
        // A sender added by hand is sent whatever it says (except secret codes).
        assertEquals(
            Decision.FORWARD,
            SmsFilter.decide("My-Bank", "Tk 500 received", extraSenders = setOf("my bank")),
        )
    }
}
