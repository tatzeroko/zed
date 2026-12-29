public with sharing class Caller {
    public void run() {
        Greeter.greet('Caller');
        String label = System.Label.Welcome;
    }
}
