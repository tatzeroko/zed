trigger Welcome on Account (before insert) {
    Greeter.greet('Account');
}
